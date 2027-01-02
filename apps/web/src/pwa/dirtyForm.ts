import { useCallback, useEffect, useRef, useState } from 'react';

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

/** A form that asks before it is left. `settling`: a save of its own is on its way; undefined when it does not save by itself. */
interface AskingForm { settling: boolean | undefined; /** Something is still unsaved in it: asked as it goes. */ holds?: () => boolean }

/** The forms that ask before they are left (`useUnsavedChanges`), while they have something to lose: Log out asks for them. */
const askingForms = new Set<AskingForm>();
/** Forms that saved by themselves and went with something unsaved: what they saved to was closed under them. */
let lost = 0;
export const lostForms = (): number => lost;
const askingListeners = new Set<() => void>();
const askingChanged = () => askingListeners.forEach((listener) => listener());

/** Nothing would be lost; or all that would is being saved; or it must be asked about. */
export function leaving(): 'free' | 'saving' | 'asks' {
  const forms = [...askingForms];
  return forms.length === 0 ? 'free' : forms.every((form) => form.settling) ? 'saving' : 'asks';
}

/** Every form with something to lose saves by itself, so the question goes once it has. */
export function savesItself(): boolean {
  return askingForms.size > 0 && [...askingForms].every((form) => form.settling !== undefined);
}

/** Calls `listener` whenever `leaving()` may have changed. */
export function onLeavingChange(listener: () => void): () => void {
  askingListeners.add(listener);
  return () => { askingListeners.delete(listener); };
}

/** Once no form is waiting for its own save alone. */
export function saveSettled(): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (leaving() === 'saving') return;
      stop();
      resolve();
    };
    const stop = onLeavingChange(check);
    check();
  });
}

export function useAsksBeforeLeaving(active: boolean, settling?: boolean, holds?: () => boolean): void {
  const form = useRef<AskingForm>({ settling });
  // Before the effect that counts the form in, so that it is never counted with an old state.
  useEffect(() => {
    form.current.settling = settling;
    form.current.holds = holds;
    askingChanged();
  }, [settling, holds]);
  useEffect(() => {
    if (!active) return undefined;
    const mine = form.current;
    askingForms.add(mine);
    askingChanged();
    return () => {
      askingForms.delete(mine);
      if (mine.holds?.()) lost += 1;
      askingChanged();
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
