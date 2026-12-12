"use client";

import { useClientValue } from "@/frontend/hooks/use-client-value";
import { newIdempotencyKey } from "@/shared/idempotency";

/**
 * Hidden per-form-instance key. Every submit of this form instance (double
 * click, retry after a network error) carries the same key, so the server
 * records the membership / payment at most once. Generated after mount to
 * avoid an SSR/hydration mismatch.
 */
export default function IdempotencyKeyInput() {
  const key = useClientValue(newIdempotencyKey, "");
  return <input type="hidden" name="idempotencyKey" value={key} />;
}
