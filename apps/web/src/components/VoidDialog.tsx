import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useApi } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { isValidReason } from './movementBody';
import { ReadOnlyReason } from './ReadOnlyReason';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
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
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // No close on cleanup: unmounting removes the element, and a close() here would fire its `close`
    // event after StrictMode's re-open and report a closing the user never asked for.
  }, []);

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
      setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="void-title"
      // Escape closes a native dialog; the parent's state must follow.
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-slate-200 p-0 text-start shadow-xl backdrop:bg-slate-900/40"
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4 p-5">
        <h2 id="void-title" className="text-lg font-bold text-slate-900">{t('movements:void.title')}</h2>
        <p className="text-sm text-slate-600">{t('movements:void.body')}</p>
        {failure && <Alert>{failure}</Alert>}
        <Field id="void-reason" label={t('movements:void.reason')} error={invalid ? t('movements:void.reasonInvalid') : undefined}>
          <Input className="min-h-11" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <ReadOnlyReason />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => ref.current?.close()}>{t('common:actions.cancel')}</Button>
          <Button type="submit" writes loading={saving} className="min-h-11">{t('movements:void.confirm')}</Button>
        </div>
      </form>
    </dialog>
  );
}
