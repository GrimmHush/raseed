import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { isolateName } from './isolateName';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';

interface Props {
  userName: string;
  /** Held in the caller's memory only. This component never persists, logs or navigates with it. */
  password: string;
  onDone: () => void;
}

/**
 * Shows a new user's temporary password. The API returns it once and there is no
 * mail transport, so the manager reads it to the user out of band; a manager who
 * loses it has to deactivate the user and create another. That is why this is hard
 * to dismiss by accident: no Escape, no backdrop click, no close button, and the
 * only way out is to confirm the password has been recorded. While it is open the
 * browser also asks before the page is closed or reloaded.
 *
 * Focus is handed back by the page that opened it, not here: the page is inert while this
 * is open, and only the page knows when that ends.
 */
export function TemporaryPasswordDialog({ userName, password, onDone }: Props) {
  const { t } = useTranslation('settings');
  const [saved, setSaved] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The first control is the copy action: the thing a manager most wants to do next.
    dialogRef.current?.querySelector<HTMLElement>('button')?.focus();
    const confirmLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', confirmLeave);
    return () => {
      window.removeEventListener('beforeunload', confirmLeave);
    };
  }, []);

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      // Deliberately not a way out.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key !== 'Tab') return;
    // Keep focus inside the dialog while it is open.
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input');
    if (!focusable || focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    // The backdrop has no click handler on purpose: clicking outside does nothing.
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="temporary-password-title"
        aria-describedby="temporary-password-body"
        onKeyDown={onKeyDown}
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl"
      >
        <h2 id="temporary-password-title" className="text-lg font-bold text-slate-900">
          {isolateName(t, 'users.password.title', userName)}
        </h2>
        <div id="temporary-password-body" className="space-y-3">
          <p className="text-sm text-slate-700">{t('users.password.body')}</p>
          {/* A password reads left to right whatever the page language. */}
          <code
            dir="ltr" // logical-css-ignore: a generated password is direction-fixed content
            className="block select-all break-all rounded-lg bg-slate-100 px-3 py-3 text-center font-mono text-lg tracking-wide text-slate-900"
          >
            {password}
          </code>
          <Alert tone="warning">
            <p className="font-semibold">{t('users.password.wontShow')}</p>
            <p>{t('users.password.lost')}</p>
          </Alert>
        </div>

        <div className="flex items-center gap-3">
          <Button variant="ghost" onClick={() => void copyPassword()} className="min-h-11">
            {t('users.password.copy')}
          </Button>
          <span role="status" className="text-sm text-slate-600">
            {copy === 'copied' && t('users.password.copied')}
            {copy === 'failed' && t('users.password.copyFailed')}
          </span>
        </div>

        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-slate-800">
          <input
            type="checkbox"
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
            className="size-5"
          />
          {t('users.password.confirm')}
        </label>
        <Button disabled={!saved} onClick={onDone} className="min-h-11 w-full">
          {t('users.password.done')}
        </Button>
      </div>
    </div>
  );
}
