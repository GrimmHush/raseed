import { useCallback, useRef } from 'react';

/**
 * Blur validation: replace only the blurred field's entry in the current errors with the fresh result, so a server
 * error on another field (ITEM_CODE_TAKEN) or a submit-only error survives. Never mutates `current`.
 */
export function blurUpdate<F extends string>(
  current: Partial<Record<F, string>>,
  field: F,
  fresh: Partial<Record<F, string>>,
): Partial<Record<F, string>> {
  const next = { ...current };
  const message = fresh[field];
  if (message === undefined) delete next[field];
  else next[field] = message;
  return next;
}

/**
 * Remembers which fields were edited since their last check, so a blur validates only a field the user changed:
 * tabbing past an untouched empty field shows nothing. `takeChanged` is true once per change.
 */
export function useChangedFields<F extends string>(): {
  markChanged(field: F): void;
  takeChanged(field: F): boolean;
  clear(): void;
} {
  const changed = useRef(new Set<F>());
  const markChanged = useCallback((field: F) => { changed.current.add(field); }, []);
  const takeChanged = useCallback((field: F) => changed.current.delete(field), []);
  const clear = useCallback(() => changed.current.clear(), []);
  return { markChanged, takeChanged, clear };
}
