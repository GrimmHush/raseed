import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogOut } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { countOutbox } from '../offline/session';
import { asksBeforeLeaving } from '../pwa/dirtyForm';
import { ConfirmDialog } from './ConfirmDialog';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

/**
 * The header's log-out button (D-046). When the signed-in user still has queued entries it warns
 * first: they stay on this phone, unsent, until that user signs in again. Sign-out clears the snapshot
 * and the reference cache but never the outbox. A form with unsaved input comes before that, with the question any other way of
 * leaving the page asks.
 *
 * The page after an emailed password link uses it too (D-212), with its own label and a next step; it then signs out without a notice.
 */
export function SignOutButton({ label, onSignedOut, className, row }: { label?: string; onSignedOut?: () => void; className?: string; /** A row of the account menu: an icon and the words, from the start. */ row?: boolean }) {
  const { t } = useTranslation(['common', 'offline']);
  const { session, logout } = useAuth();
  const [queued, setQueued] = useState(0);
  /** The question about unsaved input is open; `queued` is what to ask about after it. */
  const [unsaved, setUnsaved] = useState<{ queued: number } | null>(null);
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
      if (asksBeforeLeaving()) setUnsaved({ queued: n });
      else if (n > 0) setQueued(n);
      else await signOut();
    } finally {
      setBusy(false);
    }
  }

  async function confirmLogout() {
    setQueued(0);
    setUnsaved(null);
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
    }
  }

  /** The next question opens as this one closes: in between, the focus would leave the account menu, which closes with this button in it. */
  function loseUnsaved(waiting: number) {
    if (waiting === 0) return void confirmLogout();
    setUnsaved(null);
    setQueued(waiting);
  }

  return (
    <>
      <Button variant="ghost" className={row ? 'group w-full !rounded-control !px-3 !font-normal hover:!bg-slate-100' : className} loading={busy} onClick={() => void onClick()}>
        {row ? (
          <span className="flex items-center gap-3 text-ink group-aria-busy:opacity-0">
            <LogOut aria-hidden className="h-5 w-5 shrink-0 text-ink-muted rtl:-scale-x-100" />
            {label ?? t('common:nav.logout')}
          </span>
        ) : label ?? t('common:nav.logout')}
      </Button>
      {unsaved && (
        <ConfirmDialog
          title={t('common:unsaved.title')}
          body={t('common:unsaved.body')}
          confirm={t('common:unsaved.leave')}
          confirmVariant="danger"
          onCancel={() => setUnsaved(null)}
          onConfirm={() => loseUnsaved(unsaved.queued)}
        />
      )}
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
  return (
    <Dialog
      open
      onClose={onCancel}
      title={t('offline:signOut.title')}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>{t('common:actions.cancel')}</Button>
          <Button onClick={onConfirm}>{t('offline:signOut.confirm')}</Button>
        </>
      }
    >
      <p className="text-md text-ink-muted">{t('offline:signOut.body', { count })}</p>
    </Dialog>
  );
}
