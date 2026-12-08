/** Messages that are safe to show to the person checking in. Anything else is internal. */
const SAFE = [
  /^Challenge expired or invalid/,
  /^Member not found in this gym\.$/,
  /^Gym not found\.$/,
  /^Unregistered or unrecognized passkey/,
  /^Biometric (passkey registration )?verification failed\.$/,
];

export function publicWebAuthnError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : "";
  return SAFE.some((re) => re.test(message)) ? message : fallback;
}
