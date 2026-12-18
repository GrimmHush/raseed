import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';

/**
 * Discard, and Retry of a SYNC_ID_CONFLICT, ask first, in the page (the native <dialog> pattern of the
 * sign-out warning), never window.confirm. Also shown by the Edit and retry route for a SYNC_ID_CONFLICT issue (F-9).
 */
export function ConfirmDialog({ title, body, confirm, dismiss, busy, confirmVariant = 'primary', onCancel, onConfirm }: {
  /** Kept for callers; the Dialog names itself. */
  id?: string; title: string; body: string; confirm: string;
  /** The dismiss button's text, when "Cancel" would read as the action itself (Cancel request); default Cancel. */
  dismiss?: string;
  /** The confirmed action is running: the confirm button shows busy and cancel is disabled. */
  busy?: boolean;
  confirmVariant?: 'primary' | 'danger';
  onCancel: () => void; onConfirm: () => void;
}) {
  const { t } = useTranslation(['offline', 'common']);
  return (
    <Dialog
      open
      // Escape must not cancel a running action, as the disabled Cancel button does not.
      onClose={busy ? () => {} : onCancel}
      title={title}
      footer={
        <>
          <Button variant="ghost" className="min-h-11" disabled={busy} onClick={onCancel}>{dismiss ?? t('common:actions.cancel')}</Button>
          <Button variant={confirmVariant} className="min-h-11" loading={busy} onClick={onConfirm}>{confirm}</Button>
        </>
      }
    >
      <p className="text-sm text-ink-muted">{body}</p>
    </Dialog>
  );
}
