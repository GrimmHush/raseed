import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, formatInt, type LocaleValue, type PaddlePreview } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { MONTHS_PER_YEAR, PriceParts, useMoney } from './money';
import type { ChangeOption, PendingChange, PlanStep } from './useCardPurchases';

/** The last step before a card is charged or something waits for the next payment; with more than one start, which (D-229). */
export function ConfirmChangeDialog({ pending, day, busy, onConfirm, onDismiss }: {
  pending: PendingChange;
  day: (iso: string) => string;
  busy: boolean;
  onConfirm: (option: ChangeOption) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation('billing');
  const { step, keeping } = pending;
  const [keep, setKeep] = useState(false);
  const options = keep && keeping ? keeping : pending.options;
  const [chosen, setChosen] = useState(0);
  const option = options[chosen] ?? options[0]!;
  const { preview } = option;
  return (
    <Dialog
      open
      // Not while it is being charged: the answer must be seen.
      onClose={busy ? () => undefined : onDismiss}
      title={pending.title}
      footer={(
        <>
          <Button variant="ghost" disabled={busy} onClick={onDismiss}>{t('billing:quote.dismiss')}</Button>
          <Button writes loading={busy} onClick={() => onConfirm(option)}>{t(preview.atRenewal ? 'billing:change.confirmFree' : 'billing:change.confirm')}</Button>
        </>
      )}
    >
      <div className="space-y-4">
        {options.length > 1 && (
          <fieldset disabled={busy} className="space-y-2">
            <legend className="mb-2 text-sm font-semibold text-ink">{t('billing:change.when')}</legend>
            {options.map((each, i) => <Start key={i} preview={each.preview} day={day} checked={i === chosen} onChoose={() => setChosen(i)} />)}
          </fieldset>
        )}
        {step && step.extraSeats + step.extraProjects > 0 && <Extras step={step} keep={keep} busy={busy} onKeep={keeping ? setKeep : undefined} />}
        <div className="space-y-3">{preview.atRenewal ? <AtRenewal preview={preview} day={day} /> : <Charge preview={preview} day={day} />}</div>
      </div>
    </Dialog>
  );
}

const Day = ({ children }: { children: string }) => <bdi className="whitespace-nowrap tabular-nums">{children}</bdi>;

/** One answer to "when": the day, and what is paid today. */
function Start({ preview, day, checked, onChoose }: { preview: PaddlePreview; day: (iso: string) => string; checked: boolean; onChoose: () => void }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  const later = preview.atRenewal && preview.nextBilledAt;
  return (
    <label className={`grid cursor-pointer grid-cols-[auto_1fr] gap-x-3 rounded-control border p-3 text-sm transition duration-150 ${checked ? 'border-brand-600 bg-brand-50' : 'border-slate-300 hover:bg-surface'}`}>
      <input type="radio" name="change-start" checked={checked} onChange={onChoose} className="row-span-2 mt-0.5 size-4 accent-brand-700" />
      <span className="font-semibold text-ink">{later ? isolateValues(t, 'billing:change.startLater', { date: <Day>{day(later)}</Day> }) : t('billing:change.startNow')}</span>
      <span className="text-ink-muted">
        {later ? t('billing:change.payNothing') : isolateValues(t, 'billing:change.payToday', { amount: minor(preview.totalMinor, preview.currency) })}
      </span>
    </label>
  );
}

/** The extras that go with the plan, and the extra projects it makes needless (D-231). */
function Extras({ step, keep, busy, onKeep }: { step: PlanStep; keep: boolean; busy: boolean; onKeep?: (keep: boolean) => void }) {
  const { t, i18n } = useTranslation('billing');
  const { usd } = useMoney();
  const n = (value: number) => <bdi className="tabular-nums">{formatInt(value, i18n.language as LocaleValue)}</bdi>;
  const { plan, interval, extraSeats, extraProjects, needed } = step;
  const saved = (extraProjects - needed) * plan.extraProjectPriceUsd * (interval === BillingInterval.ANNUAL ? MONTHS_PER_YEAR : 1);
  const covered = plan.maxProjects === null ? 'unlimited' : needed === 0 ? 'all' : 'some';
  return (
    <div data-testid="plan-extras" className="space-y-2 rounded-control bg-surface p-3 text-sm text-ink">
      {onKeep && (
        <>
          <p>{isolateValues(t, `billing:extras.${covered}`, { plan: t(`billing:plans.${plan.id}`), max: n(plan.maxProjects ?? 0), needed: n(needed), owned: n(extraProjects) })}</p>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" checked={keep} disabled={busy} onChange={(e) => onKeep(e.target.checked)} className="size-4 shrink-0 accent-brand-700" />
            <span>{isolateValues(t, `billing:extras.keep_${interval}`, { price: usd(saved) })}</span>
          </label>
        </>
      )}
      <p className="font-semibold">{t('billing:extras.then')}</p>
      <PriceParts plan={plan} held={{ interval, extraSeats, extraProjects: keep ? extraProjects : needed }} />
    </div>
  );
}

/** Nothing is charged today: what is paid, and from when. */
function AtRenewal({ preview, day }: { preview: PaddlePreview; day: (iso: string) => string }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  return (
    <>
      <p className="text-sm text-ink">{t('billing:change.nothingNow')}</p>
      {preview.nextTotalMinor !== null && preview.nextBilledAt && (
        <p data-testid="charge-next" className="text-sm text-ink">
          {isolateValues(t, 'billing:change.nextPayment', { amount: minor(preview.nextTotalMinor, preview.currency), date: <Day>{day(preview.nextBilledAt)}</Day> })}
        </p>
      )}
    </>
  );
}

function Charge({ preview, day }: { preview: PaddlePreview; day: (iso: string) => string }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  const amount = (value: number) => minor(value, preview.currency);
  return (
    <>
      <p className="text-sm text-ink">{t('billing:change.chargedNow')}</p>
      <dl data-testid="charge-today" className="space-y-1 text-sm text-ink">
        <Line label={t('billing:change.net')}>{amount(preview.netMinor)}</Line>
        <Line label={t('billing:change.tax')}>{amount(preview.taxMinor)}</Line>
        <Line label={t('billing:change.total')} strong>{amount(preview.totalMinor)}</Line>
      </dl>
      {preview.atMinimum && <p className="text-sm text-ink">{t('billing:change.minimum')}</p>}
      {preview.nextTotalMinor !== null && preview.nextBilledAt && (
        <p data-testid="charge-next" className="text-sm text-ink">
          {isolateValues(t, 'billing:change.next', { amount: amount(preview.nextTotalMinor), date: <Day>{day(preview.nextBilledAt)}</Day> })}
        </p>
      )}
      <p className="text-sm text-ink-muted">{t('billing:refundRule')}</p>
    </>
  );
}

function Line({ label, strong, children }: { label: string; strong?: boolean; children: ReactNode }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t border-slate-200 pt-1 font-semibold' : ''}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
