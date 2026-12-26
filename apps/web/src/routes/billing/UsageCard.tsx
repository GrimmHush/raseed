import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatInt, type BillingPlan, type BillingSummary, type LocaleValue } from '@raseed/shared';
import { ReadOnlyReason } from '../../components/ReadOnlyReason';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import type { AddOn } from './AddOnDialog';
import { allInUse, InUseReason, type Held } from './InUse';
import type { NextPurchase } from './ChangePlanCard';

/** Projects and seats in one place (D-220): what is used, and the buttons that change how many there are. */
export function UsageCard({ summary, plan, trialing, canBuy, cancelling, next, busy, reason, onAsk }: {
  summary: BillingSummary;
  /** The plan the next payment is for: what is left without extras is counted from it. */
  plan: BillingPlan;
  trialing: boolean;
  /** A live card subscription that is not set to cancel. */
  canBuy: boolean;
  cancelling: boolean;
  /** What the next payment changes: fewer is counted from there. */
  next: NextPurchase | null;
  busy: boolean;
  /** Why nothing can be bought now, when it cannot. */
  reason: ReactNode;
  onAsk: (addOn: AddOn) => void;
}) {
  const { t, i18n } = useTranslation('billing');
  const n = (value: number) => formatInt(value, i18n.language as LocaleValue);
  const { projects, seats } = summary.usage;
  const owned = summary.subscription.extraProjects;
  const held: Held = { owned: next?.extraProjects ?? owned, used: projects.used, included: plan.maxProjects };
  return (
    <Card title={t('billing:usage.title')} className="space-y-3">
      {reason || <ReadOnlyReason />}
      <ul className="divide-y divide-slate-200">
        <Row
          testId="billing-projects"
          name={t('billing:summary.projects')}
          used={projects.max === null
            ? t('billing:summary.projectsUnlimited', { used: n(projects.used) })
            : t('billing:summary.projectsUsage', { used: n(projects.used), max: n(projects.max) })}
          note={owned > 0 ? t('billing:usage.extra', { n: n(owned) }) : null}
        >
          {trialing && <Button variant="secondary" size="sm" disabled={busy} onClick={() => onAsk({ kind: 'set', held })}>{t('billing:usage.setProjects')}</Button>}
          {!trialing && !cancelling && held.owned > 0 && (
            <Button variant="ghost" size="sm" disabled={busy || allInUse(held)} aria-describedby={allInUse(held) ? 'projects-in-use' : undefined} onClick={() => onAsk({ kind: 'lower', held })}>
              {t('billing:usage.fewerProjects')}
            </Button>
          )}
          {!trialing && <Button writes variant="secondary" size="sm" disabled={busy || !canBuy} onClick={() => onAsk({ kind: 'projects' })}>{t('billing:usage.addProjects')}</Button>}
          {!trialing && !cancelling && allInUse(held) && <InUseReason held={held} id="projects-in-use" />}
        </Row>
        {seats.map((seat) => {
          const extra = next?.seats.find((s) => s.projectId === seat.projectId)?.extraSeats ?? seat.extraSeats;
          const project = { id: seat.projectId, name: seat.name };
          const heldSeats: Held = { owned: extra, used: seat.used, included: plan.seatsPerProject, project };
          const removable = !trialing && !cancelling && extra > 0;
          const full = removable && allInUse(heldSeats);
          const reasonId = `seats-in-use-${seat.projectId}`;
          return (
            <Row
              key={seat.projectId}
              name={<bdi>{seat.name}</bdi>}
              used={t('billing:summary.seatUsage', { count: seat.total, used: n(seat.used), total: n(seat.total) })}
              note={seat.extraSeats > 0 ? t('billing:usage.extra', { n: n(seat.extraSeats) }) : null}
            >
              {trialing && (
                <Button variant="secondary" size="sm" disabled={busy} aria-label={t('billing:usage.setSeatsLabel', { name: seat.name })} onClick={() => onAsk({ kind: 'setSeats', held: heldSeats, project })}>
                  {t('billing:usage.setSeats')}
                </Button>
              )}
              {removable && (
                <Button variant="ghost" size="sm" disabled={busy || full} aria-describedby={full ? reasonId : undefined} aria-label={t('billing:usage.fewerSeatsLabel', { name: seat.name })} onClick={() => onAsk({ kind: 'fewerSeats', held: heldSeats, project })}>
                  {t('billing:usage.fewerSeats')}
                </Button>
              )}
              {!trialing && (
                <Button writes variant="secondary" size="sm" disabled={busy || !canBuy} aria-label={t('billing:usage.addSeatsLabel', { name: seat.name })} onClick={() => onAsk({ kind: 'seats', project })}>
                  {t('billing:usage.addSeats')}
                </Button>
              )}
              {full && <InUseReason held={heldSeats} id={reasonId} />}
            </Row>
          );
        })}
      </ul>
    </Card>
  );
}

function Row({ name, used, note, testId, children }: { name: ReactNode; used: string; note: string | null; testId?: string; children?: ReactNode }) {
  return (
    <li data-testid={testId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div>
        <p className="font-semibold text-ink">{name}</p>
        <p className="text-sm text-ink-muted">{used}{note && <> ({note})</>}</p>
      </div>
      <div className="flex flex-wrap gap-2 sm:max-w-2xl sm:justify-end">{children}</div>
    </li>
  );
}
