import { useCallback, useEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from 'react';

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

/** For a Quantity that takes the focus from a pick made with Enter: the key still held down must not submit the form from there. */
export function ignoreHeldEnter(event: KeyboardEvent<HTMLInputElement>): void {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}

/**
 * M22 final review (I1): true when the focus is leaving a field for the form's submit button. A blur that changes an
 * error moves the layout (the static submit row on sm+ widths), so the mouseup of that click can land off the button
 * and the click is lost; the submit validates anyway, so the blur says nothing. Safari on macOS does not focus a button
 * on click (relatedTarget is null), so there the blur still runs: a known limit.
 * The same for a control that belongs to the field itself (a password's Show button, `data-same-field`).
 */
export function blurIntoSubmit(event: { relatedTarget: EventTarget | null }): boolean {
  const to = event.relatedTarget;
  return to instanceof Element && to.closest('button[type="submit"], [data-submit], [data-same-field]') !== null;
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

type Errors = Record<string, string>;

/** A change of the first field re-checks the second when that one shows an error: a repeated password, or a problem of the
 * pair that is shown on the other one (a project or a person, an email or a phone). */
const LINKED: Partial<Record<string, string>> = { newPassword: 'confirmPassword', personName: 'projectId', phone: 'email' };

/**
 * M32 ruling 5, for every form: a field says nothing while it is first typed in, is checked on leaving it if it was
 * edited, and once it shows an error is re-checked at each keystroke, so the message goes the moment the value is
 * right. `check` is the form's own full check (the one its submit runs), called after React has the new value, so it
 * may read state or the form's fields. Fields are known by their `name`. A server's refusal of a field goes on its next edit.
 */
export function useFormErrors(check: (form: HTMLFormElement) => Errors) {
  const [errors, setErrors] = useState<Errors>({});
  const latest = useRef({ check, errors });
  latest.current = { check, errors };
  const { markChanged, takeChanged, clear: clearChanged } = useChangedFields<string>();
  const [edited, setEdited] = useState<{ field: string; form: HTMLFormElement } | null>(null);
  const [refused, setRefused] = useState<HTMLFormElement | null>(null);

  useEffect(() => {
    if (!edited) return;
    const fresh = latest.current.check(edited.form);
    const linked = LINKED[edited.field];
    setErrors((current) => [edited.field, linked].reduce<Errors>(
      (next, field) => (field !== undefined && field in next ? (blurUpdate(next, field, fresh) as Errors) : next), current,
    ));
  }, [edited]);

  useEffect(() => {
    if (!refused) return;
    setRefused(null);
    refused.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [refused]);

  // React's change event, not `input`: a native select fires `input` first, and a render between the two puts a
  // controlled select back to its old value, losing the choice.
  const onChange = useCallback((event: FormEvent<HTMLFormElement>) => {
    const field = (event.target as HTMLInputElement).name;
    if (!field) return;
    markChanged(field);
    const shown = latest.current.errors;
    if (field in shown || (LINKED[field] ?? '') in shown) setEdited({ field, form: event.currentTarget });
  }, [markChanged]);

  const onBlur = useCallback((event: FocusEvent<HTMLFormElement>) => {
    const field = (event.target as HTMLElement & { name?: string }).name;
    if (!field || blurIntoSubmit(event) || !takeChanged(field)) return;
    const fresh = latest.current.check(event.currentTarget);
    setErrors((current) => blurUpdate(current, field, fresh) as Errors);
  }, [takeChanged]);

  /** A refused submit: shows `next` and, given the form, moves the focus to its first field with a problem. */
  const refuse = useCallback((next: Errors, form?: HTMLFormElement) => {
    clearChanged();
    setErrors(next);
    if (form) setRefused(form);
  }, [clearChanged]);

  const clear = useCallback(() => {
    clearChanged();
    setErrors({});
  }, [clearChanged]);

  return { errors, refuse, clear, formProps: { onChange, onBlur } };
}

/**
 * For a form that keeps its own errors: `recheck(what)` runs `check(what)` once React has the value just typed, so a
 * message can go at the keystroke that puts it right (useFormErrors does this by itself).
 */
export function useRecheck<T>(check: (what: T) => void): (what: T) => void {
  const latest = useRef(check);
  latest.current = check;
  const [asked, setAsked] = useState<{ what: T } | null>(null);
  useEffect(() => {
    if (asked) latest.current(asked.what);
  }, [asked]);
  return useCallback((what: T) => setAsked({ what }), []);
}
