/**
 * Client-safe: turns a thrown Server Action error into text for the user. Production
 * builds replace server messages with a generic "omitted in production" notice, which
 * must never be shown as-is.
 */
export function actionErrorMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : "";
  if (!message || /omitted in production|Server Components render|digest/i.test(message)) return fallback;
  return message.length > 200 ? fallback : message;
}
