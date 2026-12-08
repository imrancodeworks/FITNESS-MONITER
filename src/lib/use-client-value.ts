import { useState, useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/**
 * A value that only exists in the browser (window.location, a random key),
 * computed once per component instance. The server render and hydration use
 * `serverValue`, so there is no hydration mismatch and no setState-in-effect.
 */
export function useClientValue<T>(factory: () => T, serverValue: T): T {
  const [read] = useState(() => {
    let computed = false;
    let value: T;
    return () => {
      if (!computed) { value = factory(); computed = true; }
      return value;
    };
  });
  return useSyncExternalStore(noopSubscribe, read, () => serverValue);
}
