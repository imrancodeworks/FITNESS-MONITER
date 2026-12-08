/**
 * A FormData's user fields as a plain object, for strict schema validation.
 * Keys starting with "$" are framework internals (e.g. Next.js "$ACTION_ID_…"
 * on progressively enhanced forms) and are never treated as user input.
 */
export function formFields(formData: FormData): Record<string, FormDataEntryValue> {
  const out: Record<string, FormDataEntryValue> = {};
  for (const [key, value] of formData.entries()) if (!key.startsWith("$")) out[key] = value;
  return out;
}
