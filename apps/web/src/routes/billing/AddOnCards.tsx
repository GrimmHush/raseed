import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EXTRA_PROJECTS_MAX, EXTRA_PROJECTS_PURCHASE_MAX, EXTRA_SEATS_PURCHASE_MAX, formatInt, type BillingSummary, type LocaleValue } from '@raseed/shared';
import { ReadOnlyReason } from '../../components/ReadOnlyReason';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';
import { westernDigits } from '../../components/westernDigits';

type Seat = BillingSummary['usage']['seats'][number];

/** A whole number from 1 to `max` as typed (either script's digits), or null. */
function quantity(text: string, max: number): number | null {
  const count = Number(westernDigits(text).trim());
  return Number.isInteger(count) && count >= 1 && count <= max ? count : null;
}

/** Extra seats per project: set on the Projects screen in the trial, bought here afterwards. */
export function SeatsCard({ seats, trialing, price, busy, onBuy }: {
  seats: readonly Seat[];
  trialing: boolean;
  price: ReactNode;
  busy: boolean;
  onBuy: (seat: Seat, count: number) => void;
}) {
  const { t } = useTranslation('billing');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [qtyError, setQtyError] = useState<string | null>(null);

  const buy = (seat: Seat) => {
    const count = quantity(qty[seat.projectId] ?? '1', EXTRA_SEATS_PURCHASE_MAX);
    setQtyError(count === null ? seat.projectId : null);
    if (count !== null) onBuy(seat, count);
  };

  if (trialing) {
    return (
      <Card title={t('billing:seats.title')} className="space-y-3">
        <p className="text-sm text-ink">{t('billing:seats.trialNote')}</p>
      </Card>
    );
  }
  return (
    <Card title={t('billing:seats.title')} className="space-y-3">
      <p className="text-sm text-ink-muted">{price}</p>
      <ReadOnlyReason />
      <ul className="space-y-3">
        {seats.map((seat) => (
          <li key={seat.projectId} className="flex flex-wrap items-end gap-3">
            <span className="min-w-40 font-semibold"><bdi>{seat.name}</bdi></span>
            <div className="w-40">
              <Field
                id={`seat-qty-${seat.projectId}`}
                label={t('billing:seats.qty', { name: seat.name })}
                error={qtyError === seat.projectId ? t('billing:seats.qtyInvalid', { max: EXTRA_SEATS_PURCHASE_MAX }) : undefined}
              >
                <Input
                  inputMode="numeric"
                  value={qty[seat.projectId] ?? '1'}
                  onChange={(e) => setQty((q) => ({ ...q, [seat.projectId]: e.target.value }))}
                />
              </Field>
            </div>
            <Button writes loading={busy} aria-label={t('billing:seats.buyLabel', { name: seat.name })} onClick={() => buy(seat)}>
              {t('billing:seats.buy')}
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Extra projects: set freely in the trial, bought while active, and lowered at any time. */
export function ExtraProjectsCard({ owned, trialing, canBuy, price, busy, lowerNote, onBuy, onSet }: {
  owned: number;
  trialing: boolean;
  canBuy: boolean;
  price: ReactNode;
  busy: boolean;
  /** What else lowering does, under the standard note. */
  lowerNote?: string;
  onBuy: (count: number) => void;
  /** Saves the count; true once saved. */
  onSet: (count: number) => Promise<boolean>;
}) {
  const { t, i18n } = useTranslation('billing');
  return (
    <Card title={t('billing:extraProjects.title')} className="space-y-3">
      <p className="text-sm text-ink-muted">{price}</p>
      <p className="text-sm font-semibold text-ink">{t('billing:extraProjects.purchased', { n: formatInt(owned, i18n.language as LocaleValue) })}</p>
      {trialing && <p className="text-sm text-ink">{t('billing:extraProjects.trialNote')}</p>}
      <ReadOnlyReason />
      {canBuy && <BuyProjects busy={busy} onBuy={onBuy} />}
      {(trialing || owned > 0) && <SetProjects owned={owned} trialing={trialing} busy={busy} lowerNote={lowerNote} onSet={onSet} />}
    </Card>
  );
}

function BuyProjects({ busy, onBuy }: { busy: boolean; onBuy: (count: number) => void }) {
  const { t } = useTranslation('billing');
  const [text, setText] = useState('1');
  const [invalid, setInvalid] = useState(false);

  const buy = () => {
    const count = quantity(text, EXTRA_PROJECTS_PURCHASE_MAX);
    setInvalid(count === null);
    if (count !== null) onBuy(count);
  };

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-40">
        <Field
          id="project-qty"
          label={t('billing:extraProjects.qty')}
          error={invalid ? t('billing:extraProjects.qtyInvalid', { max: EXTRA_PROJECTS_PURCHASE_MAX }) : undefined}
        >
          <Input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </div>
      <Button writes loading={busy} aria-label={t('billing:extraProjects.buyLabel')} onClick={buy}>{t('billing:extraProjects.buy')}</Button>
    </div>
  );
}

function SetProjects({ owned, trialing, busy, lowerNote, onSet }: {
  owned: number;
  trialing: boolean;
  busy: boolean;
  lowerNote?: string;
  onSet: (count: number) => Promise<boolean>;
}) {
  const { t } = useTranslation('billing');
  /** Null shows the saved count. */
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const limit = trialing ? EXTRA_PROJECTS_MAX : owned;

  const save = async () => {
    const raw = westernDigits(text ?? String(owned)).trim();
    const value = /^[0-9]+$/.test(raw) ? Number(raw) : null;
    if (value === null || value > limit) {
      setError(t(trialing ? 'billing:extraProjects.setInvalid' : 'billing:extraProjects.lowerInvalid', { max: limit }));
      return;
    }
    setError(null);
    if (await onSet(value)) setText(null);
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <Field id="project-set" label={t(trialing ? 'billing:extraProjects.setLabel' : 'billing:extraProjects.lowerLabel')} error={error ?? undefined}>
            <Input inputMode="numeric" value={text ?? String(owned)} onChange={(e) => setText(e.target.value)} />
          </Field>
        </div>
        <Button loading={busy} onClick={() => void save()}>{t(trialing ? 'billing:extraProjects.save' : 'billing:extraProjects.lower')}</Button>
      </div>
      {!trialing && <p className="text-xs text-ink-subtle">{t('billing:extraProjects.lowerNote')}</p>}
      {!trialing && lowerNote && <p className="text-xs text-ink-subtle">{lowerNote}</p>}
    </div>
  );
}
