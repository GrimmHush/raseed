import { useEffect } from 'react';

/**
 * A module-level count of mounted movement forms with unsaved input (D-047). The update banner's
 * Reload asks for confirmation while it is above zero, so an update never discards a half-typed
 * entry. A count, not a boolean, so two forms cannot clear each other's flag.
 */
let dirtyForms = 0;

export function hasDirtyForm(): boolean {
  return dirtyForms > 0;
}

/** Marks the calling form dirty while `dirty` holds, and clears the mark on unmount. */
export function useDirtyForm(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return undefined;
    dirtyForms += 1;
    return () => {
      dirtyForms -= 1;
    };
  }, [dirty]);
}
