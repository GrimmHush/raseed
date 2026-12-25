import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { isValidReason } from './movementBody';
import { ReadOnlyReason } from './ReadOnlyReason';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Field } from './ui/Field';
import { Input } from './ui/Input';

/**
 * Voids one movement, with the reason the ledger keeps. A native modal <dialog>, never
 * `window.confirm`: it is styled and translated like the rest of the page and it follows the
 * document's direction. Mounted only while it is wanted, so each opening starts empty.
 *
 * The reason rule is the shared one (`isValidReason`). Whether the movement may be voided at all is
 * the server's: this is only offered where the row's `actions.void` said so, and a refusal that still
 * arrives is shown translated, in place.
 */
export function VoidDialog({ movementId, onClose, onVoided }: {
  movementId: string;
  onClose: () => void;
  /** Called once the server has voided the movement, so the caller can re-read what it shows. */
  onVoided: () => void;
}) {
  const { t } = useTranslation(['movements', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const text = reason.trim();
    if (!isValidReason(text)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setSaving(true);
    try {
      await api.voidMovement(movementId, { reason: text });
      onVoided();
    } catch (error) {
      // The shared words say to enter a smaller quantity, and there is none here to enter.
      const used = error instanceof ApiError && error.code === ERROR_CODES.INSUFFICIENT_STOCK;
      setFailure(used ? t('movements:void.stockUsed') : forError(error));
      setSaving(false);
    }
  }

  return (
    // Escape reaches onClose; the parent's state must follow.
    <Dialog open onClose={onClose} title={t('movements:void.title')}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('movements:void.body')}</p>
        {failure && <Alert>{failure}</Alert>}
        <Field id="void-reason" label={t('movements:void.reason')} error={invalid ? t('movements:void.reasonInvalid') : undefined} required>
          <Input className="min-h-11" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <ReadOnlyReason />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" writes loading={saving} className="min-h-11">{t('movements:void.confirm')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
