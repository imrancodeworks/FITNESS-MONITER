import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { prisma } from "@/lib/prisma";
import { webauthnOrigin, webauthnRpId } from "@/lib/env";
import { evaluateAccess, type VerifiedStatus } from "@/lib/access";
import { slotAccessOptions } from "@/lib/slot-access";
import { accessMemberInclude } from "@/lib/devices";
import { istDateKey } from "@/lib/time";
import { writeAudit } from "@/lib/audit";

const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface WebAuthnGateResult {
  allowed: boolean;
  verifiedStatus: VerifiedStatus;
  memberName: string;
  memberId: string;
  reason: string;
  daysLeft: number | null;
  attendanceId?: string;
}

/**
 * Saves a fresh cryptographic challenge to PostgreSQL with a 5-minute expiry.
 */
export async function saveWebAuthnChallenge(
  gymId: string,
  challenge: string,
  type: "REGISTRATION" | "AUTHENTICATION",
  memberId?: string
): Promise<void> {
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);

  // Opportunistic cleanup of expired challenges
  if (Math.random() < 0.05) {
    await prisma.webAuthnChallenge.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    }).catch(() => {});
  }

  await prisma.webAuthnChallenge.create({
    data: {
      gymId,
      challenge,
      type,
      memberId: memberId || null,
      expiresAt,
    },
  });
}

/**
 * Consumes and deletes a challenge from PostgreSQL atomically (replay attack prevention).
 */
export async function consumeWebAuthnChallenge(
  gymId: string,
  challengeStr: string,
  type: "REGISTRATION" | "AUTHENTICATION"
) {
  const now = new Date();
  return await prisma.$transaction(async (tx) => {
    const row = await tx.webAuthnChallenge.findFirst({
      where: {
        gymId,
        challenge: challengeStr,
        type,
        expiresAt: { gt: now },
      },
    });

    if (!row) {
      throw new Error("Challenge expired or invalid. Please retry check-in.");
    }

    // Atomic consumption: cannot be used again
    await tx.webAuthnChallenge.delete({ where: { id: row.id } });
    return row;
  });
}

/**
 * Generates registration options for registering a member's platform biometric authenticator.
 */
export async function getMemberRegistrationOptions(gymId: string, memberId: string) {
  const gym = await prisma.gym.findUnique({
    where: { id: gymId },
    select: { id: true, name: true },
  });
  if (!gym) throw new Error("Gym not found.");

  const member = await prisma.member.findFirst({
    where: { id: memberId, gymId },
    select: { id: true, fullName: true, memberId: true, phoneNumber: true },
  });
  if (!member) throw new Error("Member not found in this gym.");

  const existingPasskeys = await prisma.memberPasskey.findMany({
    where: { gymId, memberId },
    select: { credentialId: true, transports: true },
  });

  const rpID = webauthnRpId();
  const options = await generateRegistrationOptions({
    rpName: gym.name,
    rpID,
    userID: Buffer.from(member.id),
    userName: member.phoneNumber || member.memberId,
    userDisplayName: member.fullName,
    attestationType: "none",
    authenticatorSelection: {
      authenticatorAttachment: "platform",
      userVerification: "required",
      residentKey: "preferred",
    },
    excludeCredentials: existingPasskeys.map((k) => ({
      id: k.credentialId,
      transports: k.transports ? JSON.parse(k.transports) : undefined,
    })),
  });

  await saveWebAuthnChallenge(gymId, options.challenge, "REGISTRATION", memberId);

  return options;
}

/**
 * Verifies platform registration response and persists the public key credential.
 */
export async function verifyMemberRegistration(
  gymId: string,
  memberId: string,
  body: RegistrationResponseJSON,
  deviceLabel?: string
) {
  const challenge = await consumeWebAuthnChallenge(gymId, body.response.clientDataJSON ? "" : "", "REGISTRATION");
  // If clientDataJSON decoded challenge check is done by simplewebauthn:
  // We locate the challenge by finding active registration challenge for this member
  // Note: we can accept the challenge from options or pass expected challenge
  throw new Error("Use verifyMemberRegistrationWithChallenge");
}

export async function verifyAndSaveRegistration(
  gymId: string,
  memberId: string,
  challengeStr: string,
  body: RegistrationResponseJSON,
  deviceLabel?: string
) {
  await consumeWebAuthnChallenge(gymId, challengeStr, "REGISTRATION");

  const rpID = webauthnRpId();
  const origin = webauthnOrigin();

  const verification = await verifyRegistrationResponse({
    response: body,
    expectedChallenge: challengeStr,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error("Biometric passkey registration verification failed.");
  }

  const { credential } = verification.registrationInfo;

  await prisma.memberPasskey.create({
    data: {
      gymId,
      memberId,
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey),
      counter: BigInt(credential.counter),
      transports: body.response.transports ? JSON.stringify(body.response.transports) : null,
      deviceLabel: deviceLabel?.slice(0, 100) || "Mobile Authenticator",
    },
  });

  return { success: true };
}

/**
 * Generates authentication options for fingerprint check-in.
 */
export async function getFingerprintAuthOptions(gymId: string, memberId?: string) {
  const rpID = webauthnRpId();

  let allowCredentials = undefined;
  if (memberId) {
    const passkeys = await prisma.memberPasskey.findMany({
      where: { gymId, memberId },
      select: { credentialId: true, transports: true },
    });
    if (passkeys.length > 0) {
      allowCredentials = passkeys.map((p) => ({
        id: p.credentialId,
        transports: p.transports ? JSON.parse(p.transports) : undefined,
      }));
    }
  }

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials,
  });

  await saveWebAuthnChallenge(gymId, options.challenge, "AUTHENTICATION", memberId);

  return options;
}

/**
 * Verifies fingerprint assertion and records gate check-in with access evaluation.
 */
export async function verifyFingerprintCheckIn(
  gymId: string,
  challengeStr: string,
  body: AuthenticationResponseJSON
): Promise<WebAuthnGateResult> {
  await consumeWebAuthnChallenge(gymId, challengeStr, "AUTHENTICATION");

  const passkey = await prisma.memberPasskey.findUnique({
    where: { credentialId: body.id },
    include: {
      member: {
        select: {
          id: true,
          fullName: true,
          isArchived: true,
          accessStatus: true,
          ...accessMemberInclude,
        },
      },
    },
  });

  if (!passkey || passkey.gymId !== gymId) {
    throw new Error("Unregistered or unrecognized passkey for this gym.");
  }

  const rpID = webauthnRpId();
  const origin = webauthnOrigin();

  const verification = await verifyAuthenticationResponse({
    response: body,
    expectedChallenge: challengeStr,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: {
      id: passkey.credentialId,
      publicKey: new Uint8Array(passkey.publicKey),
      counter: Number(passkey.counter),
    },
    requireUserVerification: true,
  });

  if (!verification.verified) {
    throw new Error("Biometric verification failed.");
  }

  // Update passkey counter and lastUsedAt inside transaction
  await prisma.memberPasskey.update({
    where: { id: passkey.id },
    data: {
      counter: BigInt(verification.authenticationInfo.newCounter),
      lastUsedAt: new Date(),
    },
  });

  // Evaluate member gate access rules (evaluates active membership, balance, freeze)
  const now = new Date();
  const decision = evaluateAccess(passkey.member, now, await slotAccessOptions(gymId));

  const dateKey = istDateKey(now);
  const externalId = `WEBAUTHN:${gymId}:${passkey.member.id}:${Math.floor(now.getTime() / 60000)}`;

  let attendanceId: string | undefined;

  if (decision.allowed) {
    // Record Attendance
    const existing = await prisma.attendance.findUnique({
      where: { gymId_externalId: { gymId, externalId } },
      select: { id: true },
    });

    if (existing) {
      attendanceId = existing.id;
    } else {
      const att = await prisma.attendance.create({
        data: {
          gymId,
          memberId: passkey.member.id,
          checkIn: now,
          date: dateKey,
          checkInType: "MOBILE_SCAN",
          punchDirection: "IN",
          verifiedStatus: "ALLOWED",
          externalId,
        },
      });
      attendanceId = att.id;
    }
  }

  return {
    allowed: decision.allowed,
    verifiedStatus: decision.status,
    memberName: passkey.member.fullName,
    memberId: passkey.member.id,
    reason: decision.reason,
    daysLeft: decision.daysLeft,
    attendanceId,
  };
}
