import { useEffect, useId, useRef, type ReactNode } from 'react';
import { focusMainHeading } from '../RouteFocus';

/**
 * The native modal <dialog> shell the app's dialogs share: showModal while `open`, the title as the
 * accessible name. Escape (the `cancel` event) is handed to `onClose` and never closes it by itself,
 * so the parent decides (a dialog that must not be dismissed passes a no-op). Closing from the parent
 * (`open` false, or unmounting) does not call `onClose`. Callers that mount it only while wanted pass
 * `open` always; no close() runs on cleanup, because unmounting removes the element and a close() would
 * fire `close` after StrictMode re-opens it.
 *
 * Focus goes back where it was when the dialog opened, once it closes or unmounts, if that element is still on
 * the page and takes focus; otherwise (the action removed or disabled it, as a row's delete does) to the screen's h1,
 * never to <body>.
 */
export function Dialog({ open, onClose, title, children, footer, describedBy }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** The id of the element in `children` that describes the dialog (aria-describedby). */
  describedBy?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const titleId = useId();
  /** What had focus when this dialog opened; null while it is not open (a dialog that never opened restores nothing). */
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
    } else if (!open) {
      if (dialog.open) dialog.close();
      restoreFocus(opener);
    }
  }, [open]);

  // Unmounted while open. React detaches the element before this cleanup runs; StrictMode's simulated unmount
  // leaves it connected (and open), so that one restores nothing.
  useEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog && !dialog.isConnected) restoreFocus(opener);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A close the parent did not ask for (a method="dialog" form) must still reach the parent's state.
      onClose={() => {
        if (!openRef.current) return;
        onClose();
        // `open` is the source of truth: browsers close a native dialog on a second Escape even when
        // `cancel` was prevented, so if the parent did not unmount or close it, put it back.
        queueMicrotask(() => {
          const dialog = ref.current;
          if (dialog && dialog.isConnected && openRef.current && !dialog.open) dialog.showModal();
        });
      }}
      className="m-auto w-[min(28rem,calc(100%-2rem))] animate-rise rounded-card bg-card p-0 text-start text-ink shadow-raised backdrop:bg-slate-900/40"
    >
      <div className="space-y-5 p-6 sm:p-7">
        <h2 id={titleId} className="text-xl font-semibold tracking-tight text-ink rtl:tracking-normal">{title}</h2>
        {children}
        {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </dialog>
  );
}

function restoreFocus(opener: { current: Element | null }): void {
  const target = opener.current;
  if (!target) return;
  opener.current = null;
  if (target !== document.body && target.isConnected && target instanceof HTMLElement) {
    target.focus();
    // A disabled or inert opener refuses focus, which would leave it on <body>.
    if (document.activeElement !== target) focusMainHeading();
  } else focusMainHeading();
}
