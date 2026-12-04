import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';

/**
 * Discard, and Retry of a SYNC_ID_CONFLICT, ask first, in the page (the native <dialog> pattern of the
 * sign-out warning), never window.confirm. Also shown by the Edit and retry route for a SYNC_ID_CONFLICT issue (F-9).
 */
export function ConfirmDialog({ id, title, body, confirm, onCancel, onConfirm }: {
  id: string; title: string; body: string; confirm: string; onCancel: () => void; onConfirm: () => void;
}) {
  const { t } = useTranslation(['offline', 'common']);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const titleId = `${id}-title`;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onCancel}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-slate-200 p-0 text-start shadow-xl backdrop:bg-slate-900/40"
    >
      <div className="space-y-4 p-5">
        <h2 id={titleId} className="text-lg font-bold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-600">{body}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => ref.current?.close()}>{t('common:actions.cancel')}</Button>
          <Button className="min-h-11" onClick={onConfirm}>{confirm}</Button>
        </div>
      </div>
    </dialog>
  );
}
