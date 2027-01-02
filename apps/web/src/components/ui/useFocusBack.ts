import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * A form that is off while it is sent takes the focus from what had it. When the send fails, or the form goes on to the next
 * entry, it goes back there, or to the control `id` if that is gone. Something that took the focus meanwhile (the summary) keeps it.
 */
export function useFocusBack(saving: boolean, id: string): void {
  const held = useRef<Element | null>(null);
  const wasSaving = useRef(false);
  // A layout effect: the browser drops the focus of a control turned off only after it.
  useLayoutEffect(() => { if (saving) held.current = document.activeElement; }, [saving]);
  useEffect(() => {
    if (wasSaving.current && !saving) {
      for (const target of [held.current, document.getElementById(id)]) {
        if (document.activeElement === document.body && target instanceof HTMLElement) target.focus({ preventScroll: true });
      }
    }
    wasSaving.current = saving;
  }, [saving, id]);
}
