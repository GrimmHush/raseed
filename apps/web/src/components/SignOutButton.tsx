import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LogOut } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import { keptCounts } from '../offline/keptCounts';
import { countOutbox } from '../offline/session';
import { leaving, lostForms, onLeavingChange, saveSettled, savesItself } from '../pwa/dirtyForm';
import { ConfirmDialog } from './ConfirmDialog';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

/**
 * The header's log-out button (D-046). When the signed-in user still has queued entries it warns
 * first: they stay on this phone, unsent, until that user signs in again. Sign-out clears the snapshot
 * and the reference cache but never the outbox. A form with unsaved input comes before that, with the question any other way of
 * leaving the page asks. One that saves by itself is waited for first, and its question goes once all is saved, as for a link.
 * Counts that are only on this device are asked about too, whether their sheet is open or not: they go with the session.
 *
 * The page after an emailed password link uses it too (D-212), with its own label and a next step; it then signs out without a notice.
 */
export function SignOutButton({ label, onSignedOut, className, row }: { label?: string; onSignedOut?: () => void; className?: string; /** A row of the account menu: an icon and the words, from the start. */ row?: boolean }) {
  const { t } = useTranslation(['common', 'offline']);
  const { session, logout } = useAuth();
  const [queued, setQueued] = useState(0);
  /** The question about unsaved input is open; `queued` is what to ask about after it, `settles` whether a save can answer it, `lost` the forms lost before the press, `kept` the counts it is about (none: a form). */
  const [unsaved, setUnsaved] = useState<{ queued: number; settles: boolean; lost: number; kept: number } | null>(null);
  // M22 Task 6: busy while the queue is counted and while the sign-out call runs (the button stays "Log out" to a screen reader).
  const [busy, setBusy] = useState(false);

  async function signOut() {
    await logout({ quiet: onSignedOut !== undefined });
    onSignedOut?.();
  }

  async function onClick() {
    setBusy(true);
    const lost = lostForms();
    // Leaving the box is what saves it, and Safari leaves the focus there when a button is pressed.
    if (savesItself() && document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    try {
      const count = () => (session ? countOutbox(session.user.id) : 0);
      let n = await count();
      if (leaving() === 'saving') {
        await saveSettled();
        n = await count();
      }
      const kept = session ? keptCounts.total(session.user.id) : 0;
      const settles = savesItself();
      if (leaving() !== 'free' || lostForms() > lost || kept > 0) setUnsaved({ queued: n, settles, lost, kept: leaving() === 'free' || settles ? kept : 0 });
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

  const userId = session?.user.id;
  /** The next question opens as this one closes: in between, the focus would leave the account menu, which closes with this button in it. */
  function loseUnsaved(waiting: number) {
    const kept = userId && unsaved && !unsaved.settles && unsaved.kept === 0 ? keptCounts.total(userId) : 0;
    if (kept > 0) return setUnsaved({ ...unsaved!, kept });
    if (waiting === 0) return void confirmLogout();
    setUnsaved(null);
    setQueued(waiting);
  }

  // All was saved while the question stood: it is answered, once.
  const answer = useRef(loseUnsaved);
  answer.current = loseUnsaved;
  useEffect(() => {
    if (!unsaved?.settles || !userId) return undefined;
    let open = true;
    const check = () => {
      if (!open || leaving() !== 'free' || lostForms() > unsaved.lost || keptCounts.total(userId) > 0) return;
      stop();
      // Counted again: what waited may have gone with the same signal.
      void countOutbox(userId).then((n) => { if (open) answer.current(n); });
    };
    const stop = onLeavingChange(check);
    check();
    return () => { open = false; stop(); };
  }, [unsaved, userId]);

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
          key={unsaved.kept > 0 ? 'counts' : 'form'}
          title={t(unsaved.kept > 0 ? 'offline:signOut.countsTitle' : 'common:unsaved.title')}
          body={unsaved.kept > 0 ? t('offline:signOut.counts', { count: unsaved.kept }) : t('common:unsaved.body')}
          confirm={t(unsaved.kept > 0 ? 'offline:signOut.confirm' : 'common:unsaved.leave')}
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
