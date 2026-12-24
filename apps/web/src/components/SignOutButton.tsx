import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { countOutbox } from '../offline/session';
import { Button } from './ui/Button';

/**
 * The header's log-out button (D-046). When the signed-in user still has queued entries it warns
 * first: they stay on this phone, unsent, until that user signs in again. Sign-out clears the snapshot
 * and the reference cache but never the outbox.
 *
 * The page after an emailed password link uses it too (D-212), with its own label and a next step; it then signs out without a notice.
 */
export function SignOutButton({ label, onSignedOut }: { label?: string; onSignedOut?: () => void }) {
  const { t } = useTranslation(['common', 'offline']);
  const { session, logout } = useAuth();
  const [queued, setQueued] = useState(0);
  // M22 Task 6: busy while the queue is counted and while the sign-out call runs (the button stays "Log out" to a screen reader).
  const [busy, setBusy] = useState(false);

  async function signOut() {
    await logout({ quiet: onSignedOut !== undefined });
    onSignedOut?.();
  }

  async function onClick() {
    setBusy(true);
    try {
      const n = session ? await countOutbox(session.user.id) : 0;
      if (n > 0) setQueued(n);
      else await signOut();
    } finally {
      setBusy(false);
    }
  }

  async function confirmLogout() {
    setQueued(0);
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="ghost" loading={busy} onClick={() => void onClick()}>{label ?? t('common:nav.logout')}</Button>
      {queued > 0 && (
        <SignOutWarning
          count={queued}
          onCancel={() => setQueued(0)}
          onConfirm={() => void confirmLogout()}
        />
      )}
    </>
  );
}

function SignOutWarning({ count, onCancel, onConfirm }: { count: number; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useTranslation(['offline', 'common']);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="sign-out-title"
      onClose={onCancel}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-slate-200 p-0 text-start shadow-xl backdrop:bg-slate-900/40"
    >
      <div className="space-y-4 p-5">
        <h2 id="sign-out-title" className="text-lg font-bold text-slate-900">{t('offline:signOut.title')}</h2>
        <p className="text-sm text-slate-600">{t('offline:signOut.body', { count })}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => ref.current?.close()}>{t('common:actions.cancel')}</Button>
          <Button className="min-h-11" onClick={onConfirm}>{t('offline:signOut.confirm')}</Button>
        </div>
      </div>
    </dialog>
  );
}
