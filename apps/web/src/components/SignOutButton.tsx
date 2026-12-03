import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { countOutbox } from '../offline/session';
import { Button } from './ui/Button';

/**
 * The header's log-out button (D-046). When the signed-in user still has queued entries it warns
 * first: they stay on this phone, unsent, until that user signs in again. Sign-out clears the snapshot
 * and the reference cache but never the outbox.
 */
export function SignOutButton() {
  const { t } = useTranslation(['common', 'offline']);
  const { session, logout } = useAuth();
  const [queued, setQueued] = useState(0);

  async function onClick() {
    const n = session ? await countOutbox(session.user.id) : 0;
    if (n > 0) setQueued(n);
    else await logout();
  }

  return (
    <>
      <Button variant="ghost" onClick={() => void onClick()}>{t('common:nav.logout')}</Button>
      {queued > 0 && (
        <SignOutWarning
          count={queued}
          onCancel={() => setQueued(0)}
          onConfirm={() => { setQueued(0); void logout(); }}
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
