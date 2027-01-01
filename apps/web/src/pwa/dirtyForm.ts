import { useCallback, useEffect, useState } from 'react';

/**
 * A module-level count of mounted forms with unsaved input (D-047): the movement forms, and the signed-out forms
 * (M21 Task 8). The update banner's Reload asks for confirmation while it is above zero, and a signed-out page
 * applies a waiting update only while it is zero, so an update never discards a half-typed entry. A count, not a
 * boolean, so two forms cannot clear each other's flag.
 */
let dirtyForms = 0;

export function hasDirtyForm(): boolean {
  return dirtyForms > 0;
}

/**
 * M22 Task 5: set when the user has already confirmed losing their input (UpdateBanner's Reload, through
 * `applyUpdate`), so the unsaved-changes `beforeunload` listener (pwa/unsavedChanges.tsx) does not ask a second time.
 * Here, not in unsavedChanges.tsx, so updateStore.ts takes no dependency on the router or the session. Bounded: if the
 * reload does not happen (no waiting worker, a failed activation), the tab-close prompt comes back after
 * UNLOAD_SUPPRESS_MS rather than staying off for the rest of the page's life.
 */
export const UNLOAD_SUPPRESS_MS = 10_000;
let unloadWarningSuppressed = false;
let suppressTimer: ReturnType<typeof setTimeout> | undefined;

export function suppressUnloadWarning(): void {
  unloadWarningSuppressed = true;
  clearTimeout(suppressTimer);
  suppressTimer = setTimeout(() => {
    unloadWarningSuppressed = false;
  }, UNLOAD_SUPPRESS_MS);
}

export function isUnloadWarningSuppressed(): boolean {
  return unloadWarningSuppressed;
}

/** For tests. */
export function resetUnloadWarning(): void {
  clearTimeout(suppressTimer);
  unloadWarningSuppressed = false;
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

/** The forms that ask before they are left (`useUnsavedChanges`), while they have something to lose: Log out asks for them. */
let askingForms = 0;

export function asksBeforeLeaving(): boolean {
  return askingForms > 0;
}

export function useAsksBeforeLeaving(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    askingForms += 1;
    return () => {
      askingForms -= 1;
    };
  }, [active]);
}

/**
 * For an uncontrolled form: returns an `onInput` handler that marks the form dirty from the first keystroke until
 * it unmounts (M21 Task 8). `held` marks it dirty too, for state a reload would lose that is not typed input.
 */
export function useTypedForm(held = false): () => void {
  const [typed, setTyped] = useState(false);
  useDirtyForm(typed || held);
  return useCallback(() => setTyped(true), []);
}
