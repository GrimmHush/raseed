import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CANCEL_NOTE_MAX, CANCEL_REASONS, SubscriptionStatus, exportAllowed, type BillingSummary, type CancelInput, type CancelReason } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { CONTROL_BORDER } from '../../components/ui/control';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';

type Subscription = BillingSummary['subscription'];

/** O1 (M17-d): a cancel on ACTIVE is scheduled for the period end; full access until then. Absent on an older API. */
export function scheduledCancel(sub: Subscription): string | null {
  return sub.status === SubscriptionStatus.ACTIVE ? (sub.cancelsAt ?? null) : null;
}

/** Cancel, or undo a scheduled cancel; nothing once cancelled. `ended`: Paddle has ended the subscription, so no undo. */
export function CancelCard({ sub, companyName, day, busy, ended = false, onCancel, onUndo }: {
  sub: Subscription;
  companyName: string;
  day: (iso: string) => string;
  busy: boolean;
  ended?: boolean;
  onCancel: (why: Omit<CancelInput, 'confirm'>) => void;
  onUndo: () => void;
}) {
  const { t } = useTranslation('billing');
  const cancelsAt = scheduledCancel(sub);
  if (cancelsAt) {
    return (
      <Card title={t('billing:cancel.title')} className="space-y-3">
        <p data-testid="cancel-scheduled" className="text-sm text-ink">
          {isolateValues(t, 'billing:cancel.scheduled', { date: <bdi className="tabular-nums">{day(cancelsAt)}</bdi> })}
        </p>
        {!ended && <Button loading={busy} onClick={() => onUndo()}>{t('billing:cancel.undo')}</Button>}
      </Card>
    );
  }
  if (sub.status === SubscriptionStatus.CANCELLED) return null;
  return <CancelForm sub={sub} companyName={companyName} day={day} busy={busy} onCancel={onCancel} />;
}

function CancelForm({ sub, companyName, day, busy, onCancel }: {
  sub: Subscription;
  companyName: string;
  day: (iso: string) => string;
  busy: boolean;
  onCancel: (why: Omit<CancelInput, 'confirm'>) => void;
}) {
  const { t } = useTranslation('billing');
  const [typedName, setTypedName] = useState('');
  // M18 (O7, D-168): why the company cancels, both optional; the note is trimmed and sent only when not blank.
  const [cancelReason, setCancelReason] = useState<CancelReason | null>(null);
  const [cancelNote, setCancelNote] = useState('');

  const submit = () => {
    const note = cancelNote.trim();
    onCancel({ ...(cancelReason ? { reason: cancelReason } : {}), ...(note ? { note } : {}) });
  };

  return (
    <Card title={t('billing:cancel.title')} className="space-y-3">
      <p className="text-sm text-ink-muted">
        {/* O1: only ACTIVE with a period end keeps access to a date; the trial, grace and read-only end at once. */}
        {sub.status === SubscriptionStatus.ACTIVE && sub.periodEndsAt
          ? isolateValues(t, 'billing:cancel.warning', { date: <bdi className="tabular-nums">{day(sub.periodEndsAt)}</bdi> })
          : t('billing:cancel.warningNow')}
      </p>
      <fieldset className="space-y-1">
        <legend className="mb-1 text-sm font-semibold text-ink">{t('billing:cancel.reasonLegend')}</legend>
        {CANCEL_REASONS.map((r) => (
          <label key={r} className="flex min-h-11 items-center gap-2 text-sm text-ink">
            <input type="radio" name="cancel-reason" value={r} checked={cancelReason === r} onChange={() => setCancelReason(r)} />
            {t(`billing:cancel.reasons.${r}`)}
          </label>
        ))}
        {/* M18 (T4 review): a way back to no reason once one was picked; it sends none, it is not a code. */}
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink">
          <input type="radio" name="cancel-reason" value="" checked={cancelReason === null} onChange={() => setCancelReason(null)} />
          {t('billing:cancel.noReason')}
        </label>
      </fieldset>
      <div className="space-y-1.5">
        <label htmlFor="cancel-note" className="block text-sm font-semibold text-ink-muted">{t('billing:cancel.noteLabel')}</label>
        <textarea
          id="cancel-note"
          dir="auto"
          rows={3}
          maxLength={CANCEL_NOTE_MAX}
          value={cancelNote}
          onChange={(e) => setCancelNote(e.target.value)}
          aria-describedby="cancel-note-hint"
          className={`w-full rounded-control border ${CONTROL_BORDER} bg-white p-2 text-sm`}
        />
        <p id="cancel-note-hint" className="text-xs text-ink-subtle">{t('billing:cancel.noteHint', { max: CANCEL_NOTE_MAX })}</p>
      </div>
      <Field id="cancel-confirm" label={t('billing:cancel.confirmLabel', { name: companyName })}>
        <Input value={typedName} onChange={(e) => setTypedName(e.target.value)} autoComplete="off" />
      </Field>
      <Button
        loading={busy}
        disabled={typedName.trim() !== companyName}
        onClick={submit}
      >
        {t('billing:cancel.button')}
      </Button>
    </Card>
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
