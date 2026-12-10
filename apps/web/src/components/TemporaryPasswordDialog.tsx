import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isolateName } from './isolateName';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

interface Props {
  userName: string;
  /** Held in the caller's memory only. This component never persists, logs or navigates with it. */
  password: string;
  onDone: () => void;
}

/**
 * Shows a temporary password, for a new user or after a reset (M8 Task 10). The API returns it once
 * and there is no mail transport, so the manager reads it to the user out of band; a manager who
 * loses it has to reset the password again. That is why this is hard
 * to dismiss by accident: no Escape (Dialog's cancel goes to a no-op), no backdrop click, no close button, and the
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

  return (
    // Escape reaches Dialog's cancel handler, whose onClose here is a deliberate no-op; a native modal
    // dialog has no backdrop click, and it keeps focus inside itself.
    <Dialog open onClose={() => {}} describedBy="temp-password-body" title={isolateName(t, 'users.password.title', userName)}>
      <div ref={dialogRef} className="space-y-4">
        <div className="space-y-3">
          <p id="temp-password-body" className="text-sm text-ink-muted">{t('users.password.body')}</p>
          {/* A password reads left to right whatever the page language. */}
          <code
            dir="ltr" // logical-css-ignore: a generated password is direction-fixed content
            className="block select-all break-all rounded-control bg-slate-100 px-3 py-3 text-center font-mono text-lg tracking-wide text-ink"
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
          <span role="status" className="text-sm text-ink-muted">
            {copy === 'copied' && t('users.password.copied')}
            {copy === 'failed' && t('users.password.copyFailed')}
          </span>
        </div>

        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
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
    </Dialog>
  );
}
