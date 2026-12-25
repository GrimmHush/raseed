import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { isolateName } from './isolateName';
import { isValidReason } from './movementBody';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Dialog } from './ui/Dialog';
import { Field } from './ui/Field';
import { Input } from './ui/Input';

interface RejectRequestDialogProps {
  requestId: string;
  requesterName: string;
  /** What was already typed as the note on the request. */
  initialReason: string;
  onClose: () => void;
  onRejected: () => void;
}

/** Turns an edit request down, with the reason its sender will read (D-218). */
export function RejectRequestDialog({ requestId, requesterName, initialReason, onClose, onRejected }: RejectRequestDialogProps) {
  const { t } = useTranslation(['movements', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const [reason, setReason] = useState(initialReason);
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const note = reason.trim();
    setInvalid(!isValidReason(note));
    if (!isValidReason(note)) return;
    setSaving(true);
    try {
      await api.rejectEditRequest(requestId, { note });
      onRejected();
    } catch (error) {
      setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={t('movements:editRequests.rejectDialog.title')}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{isolateName(t, 'movements:editRequests.rejectDialog.body', requesterName)}</p>
        <Field id="reject-reason" label={t('movements:void.reason')} error={invalid ? t('movements:void.reasonInvalid') : undefined} required>
          <Input className="min-h-11" maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        {failure && <Alert>{failure}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" variant="danger" writes loading={saving} className="min-h-11">{t('movements:editRequests.rejectDialog.confirm')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
