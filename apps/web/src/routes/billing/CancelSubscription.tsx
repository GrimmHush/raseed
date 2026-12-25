import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { CANCEL_NOTE_MAX, CANCEL_REASONS, SubscriptionStatus, exportAllowed, type BillingSummary, type CancelInput, type CancelReason } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { CONTROL } from '../../components/ui/control';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField } from '../../components/ui/SelectField';

type Subscription = BillingSummary['subscription'];
type Why = Omit<CancelInput, 'confirm'>;

const FORM_ID = 'cancel-form';
/** `/settings/billing?cancel=1` opens the dialog, in every state that can be cancelled (the help article links to it). */
const CANCEL_PARAM = 'cancel';

/** O1 (M17-d): a cancel on ACTIVE is scheduled for the period end; full access until then. Absent on an older API. */
export function scheduledCancel(sub: Subscription): string | null {
  return sub.status === SubscriptionStatus.ACTIVE ? (sub.cancelsAt ?? null) : null;
}

/** Whether the dialog is wanted, and whether it may be shown: not once cancelled, nor while a cancel is scheduled. */
export function useCancelDialog(sub: Subscription) {
  const [params, setParams] = useSearchParams();
  const linked = params.has(CANCEL_PARAM);
  const [wanted, setWanted] = useState(linked);
  // Dropped once read, so a reload does not ask again.
  useEffect(() => {
    if (!linked) return;
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete(CANCEL_PARAM);
      return next;
    }, { replace: true });
  }, [linked, setParams]);
  const possible = sub.status !== SubscriptionStatus.CANCELLED && scheduledCancel(sub) === null;
  return { open: wanted && possible, setOpen: setWanted };
}

/**
 * Whether the page offers to cancel (D-220): only where there is a subscription, never in a trial, which ends by itself.
 * A card that can still be charged counts, whatever the status.
 */
export function offersCancel(sub: Subscription, hasCard: boolean): boolean {
  if (sub.status === SubscriptionStatus.CANCELLED || scheduledCancel(sub)) return false;
  return hasCard || sub.status === SubscriptionStatus.ACTIVE || sub.status === SubscriptionStatus.GRACE;
}

export function CancelLink({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation('billing');
  return (
    <button type="button" onClick={onOpen} className="min-h-11 text-sm text-ink-muted underline underline-offset-2 hover:text-ink">
      {t('billing:cancel.button')}
    </button>
  );
}

/** Says what cancelling does and asks why (optional). One press cancels: most can be undone, and paying again restores the rest. */
export function CancelDialog({ sub, day, busy, error, onCancel, onClose }: {
  sub: Subscription;
  day: (iso: string) => string;
  busy: boolean;
  error: string | null;
  onCancel: (why: Why) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('billing');
  // M18 (O7, D-168): why the company cancels, both optional; the note is trimmed and sent only when not blank.
  const [reason, setReason] = useState<CancelReason | ''>('');
  const [note, setNote] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = note.trim();
    onCancel({ ...(reason ? { reason } : {}), ...(trimmed ? { note: trimmed } : {}) });
  };

  return (
    <Dialog
      open
      onClose={busy ? () => undefined : onClose}
      title={t('billing:cancel.title')}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t('billing:cancel.keep')}</Button>
          <Button type="submit" form={FORM_ID} variant="danger" loading={busy}>{t('billing:cancel.button')}</Button>
        </>
      )}
    >
      <form id={FORM_ID} noValidate onSubmit={submit} className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <p className="text-sm text-ink">
          {/* O1: only ACTIVE with a period end keeps access to a date; the trial, grace and read-only end at once. */}
          {sub.status === SubscriptionStatus.ACTIVE && sub.periodEndsAt
            ? isolateValues(t, 'billing:cancel.warning', { date: <bdi className="tabular-nums">{day(sub.periodEndsAt)}</bdi> })
            : t('billing:cancel.warningNow')}
        </p>
        <SelectField id="cancel-reason" label={t('billing:cancel.reasonLegend')} value={reason} onChange={(e) => setReason(e.target.value as CancelReason | '')}>
          <option value="">{t('billing:cancel.noReason')}</option>
          {CANCEL_REASONS.map((r) => <option key={r} value={r}>{t(`billing:cancel.reasons.${r}`)}</option>)}
        </SelectField>
        <div className="space-y-1.5">
          <label htmlFor="cancel-note" className="block text-sm font-semibold text-ink">{t('billing:cancel.noteLabel')}</label>
          <textarea
            id="cancel-note"
            dir="auto"
            rows={2}
            maxLength={CANCEL_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby="cancel-note-hint"
            className={`min-h-12 w-full ${CONTROL}`}
          />
          <p id="cancel-note-hint" className="text-xs text-ink-subtle">{t('billing:cancel.noteHint', { max: CANCEL_NOTE_MAX })}</p>
        </div>
      </form>
    </Dialog>
  );
}

/** The one data export a read-only or cancelled company may ask for. */
export function ExportCard({ sub, busy, onRequest }: { sub: Subscription; busy: boolean; onRequest: () => void }) {
  const { t } = useTranslation('billing');
  if (!exportAllowed(sub.status)) return null;
  const readOnly = sub.status === SubscriptionStatus.READ_ONLY;
  return (
    <Card title={t('billing:export.title')} className="space-y-3">
      {sub.exportUsed ? (
        <p className="text-sm text-ink">{t('billing:export.used')}</p>
      ) : sub.exportRequestedAt ? (
        <p className="text-sm text-ink">{t('billing:export.requested')}</p>
      ) : (
        <>
          <p className="text-sm text-ink-muted">{t(readOnly ? 'billing:export.introReadOnly' : 'billing:export.intro')}</p>
          <Button loading={busy} onClick={() => onRequest()}>{t('billing:export.request')}</Button>
        </>
      )}
    </Card>
  );
}
