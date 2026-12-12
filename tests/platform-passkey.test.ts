import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());
import bcrypt from 'bcryptjs';
import { prisma } from '../src/backend/prisma';
import { encryptSecret } from '../src/backend/crypto';
import { generateTotpCode, generateTotpSecret } from '../src/backend/totp';
import { platformAdminLogin, platformLoginInternals } from '../src/backend/platform-auth';
import { createLoginOptions, createRegistrationOptions, readPasskeyChallenge, signPasskeyChallenge, verifyAndStoreRegistration } from '../src/backend/platform-passkey';
import { webauthnOrigin, webauthnRpId } from '../src/backend/env';

import { SoftAuthenticator as BaseAuthenticator } from './helpers/soft-authenticator';

/** Software platform authenticator for this server's RP ID and origin. */
class SoftAuthenticator extends BaseAuthenticator {
  constructor(origin = webauthnOrigin(), rpId = webauthnRpId()) { super(origin, rpId); }
}

const runId = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
const password = `Pk-${runId}-Str0ng!pass`;
const createdAdmins: string[] = [];
async function makeAdmin(tag: string) {
  const totpSecret = generateTotpSecret();
  const admin = await prisma.platformAdmin.create({ data: { email: `passkey-${tag}-${runId}@test.local`, name: `Passkey ${tag}`, passwordHash: await bcrypt.hash(password, 4), totpSecretEncrypted: encryptSecret(totpSecret), totpEnabled: true } });
  createdAdmins.push(admin.id);
  return { ...admin, totpSecret };
}
let ipSeq = 10;
function headers() { ipSeq += 1; return new Headers({ 'x-forwarded-for': `198.51.100.${ipSeq}` }); }
async function clearLockout(email: string) {
  await prisma.rateLimit.deleteMany({ where: { key: platformLoginInternals.accountRateKey(email) } });
}
function currentTotp(secret: string) { return generateTotpCode(secret, Math.floor(Date.now() / 30_000)); }

after(async () => {
  // Audit rows are append-only (FK Restrict), so test operators are deactivated, not deleted.
  await prisma.platformAdminPasskey.deleteMany({ where: { adminId: { in: createdAdmins } } });
  await prisma.platformAdmin.updateMany({ where: { id: { in: createdAdmins } }, data: { isActive: false } });
  await prisma.$disconnect();
});

describe('Super-Admin passkey two-step verification', () => {
  it('enrols a Face ID / fingerprint passkey, then requires it instead of TOTP', async () => {
    const admin = await makeAdmin('main');
    const device = new SoftAuthenticator();

    // Before enrolment: password + authenticator code works.
    const totpLogin = await platformAdminLogin({ email: admin.email, password, code: currentTotp(admin.totpSecret), headers: headers() });
    assert.equal(totpLogin.ok, true);

    // Enrol: options demand a resident key with user verification (biometric / device PIN).
    const regOptions = await createRegistrationOptions(admin);
    assert.equal(regOptions.authenticatorSelection?.residentKey, 'required');
    assert.equal(regOptions.authenticatorSelection?.userVerification, 'required');
    const stored = await verifyAndStoreRegistration(admin.id, regOptions.challenge, device.register(regOptions.challenge), 'iPhone (Face ID)');
    assert.equal(stored.deviceLabel, 'iPhone (Face ID)');

    // Duplicate registration of the same credential is refused.
    const again = await createRegistrationOptions(admin);
    assert.equal(again.excludeCredentials?.length, 1);
    await assert.rejects(verifyAndStoreRegistration(admin.id, again.challenge, device.register(again.challenge), 'dup'), /already registered/);

    // After enrolment: TOTP alone is no longer accepted (phishing-resistant factor required).
    await clearLockout(admin.email);
    const totpAfter = await platformAdminLogin({ email: admin.email, password, code: currentTotp(admin.totpSecret), headers: headers() });
    assert.equal(totpAfter.ok, false);

    // Passkey sign-in succeeds and records the method.
    await clearLockout(admin.email);
    const loginOptions = await createLoginOptions();
    const assertion = device.assert(loginOptions.challenge);
    const passkeyLogin = await platformAdminLogin({ email: admin.email, password, code: '', headers: headers(), assertion, expectedChallenge: loginOptions.challenge });
    assert.equal(passkeyLogin.ok, true);
    assert.equal(passkeyLogin.ok && passkeyLogin.method, 'passkey');

    // Replaying the exact same assertion + challenge is rejected.
    await clearLockout(admin.email);
    const replay = await platformAdminLogin({ email: admin.email, password, code: '', headers: headers(), assertion, expectedChallenge: loginOptions.challenge });
    assert.equal(replay.ok, false);

    // Correct passkey but wrong password is rejected.
    await clearLockout(admin.email);
    const fresh = await createLoginOptions();
    const wrongPassword = await platformAdminLogin({ email: admin.email, password: 'wrong-password', code: '', headers: headers(), assertion: device.assert(fresh.challenge), expectedChallenge: fresh.challenge });
    assert.equal(wrongPassword.ok, false);

    // A forged signature (attacker key, victim credential id) is rejected.
    await clearLockout(admin.email);
    const forged = await createLoginOptions();
    const attackerKey = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
    const forgedLogin = await platformAdminLogin({ email: admin.email, password, code: '', headers: headers(), assertion: device.assert(forged.challenge, attackerKey), expectedChallenge: forged.challenge });
    assert.equal(forgedLogin.ok, false);
  });

  it("never accepts one operator's passkey for another operator's account", async () => {
    const owner = await makeAdmin('owner');
    const victim = await makeAdmin('victim');
    const device = new SoftAuthenticator();
    const reg = await createRegistrationOptions(owner);
    await verifyAndStoreRegistration(owner.id, reg.challenge, device.register(reg.challenge), 'Owner phone');
    const options = await createLoginOptions();
    const result = await platformAdminLogin({ email: victim.email, password, code: '', headers: headers(), assertion: device.assert(options.challenge), expectedChallenge: options.challenge });
    assert.equal(result.ok, false);
  });

  it('rejects an assertion made for a different website (phishing origin)', async () => {
    const admin = await makeAdmin('phish');
    const real = new SoftAuthenticator();
    const reg = await createRegistrationOptions(admin);
    await verifyAndStoreRegistration(admin.id, reg.challenge, real.register(reg.challenge), 'Android (fingerprint)');
    const phishing = Object.assign(Object.create(Object.getPrototypeOf(real)), real, { origin: 'https://evil.example' }) as SoftAuthenticator;
    const options = await createLoginOptions();
    const result = await platformAdminLogin({ email: admin.email, password, code: '', headers: headers(), assertion: phishing.assert(options.challenge), expectedChallenge: options.challenge });
    assert.equal(result.ok, false);
  });

  it('binds challenge cookies to purpose and rejects tampering', async () => {
    const token = await signPasskeyChallenge('abc123', 'login', null);
    assert.deepEqual(await readPasskeyChallenge(token, 'login'), { challenge: 'abc123', adminId: null });
    assert.equal(await readPasskeyChallenge(token, 'register'), null);
    assert.equal(await readPasskeyChallenge(`${token.slice(0, -3)}AAA`, 'login'), null);
    assert.equal(await readPasskeyChallenge(undefined, 'login'), null);
  });
});
