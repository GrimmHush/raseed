import { useTranslation } from 'react-i18next';
import { formatMoney, formatQty, type LocaleValue } from '@raseed/shared';
import type { CardRow } from '../api/queries';
import { localDay } from './movementBody';

const DASH = '—';

function Badge({ tone, children }: { tone: 'slate' | 'amber'; children: string }) {
  const colours = tone === 'amber' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700';
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${colours}`}>{children}</span>;
}

/**
 * The ledger itself. Every figure is the server's: the running balance in particular is computed by
 * the API because a client summing a paginated ledger gets page two wrong (section 13).
 *
 * The flags are reported, not judged. A voided row stays visible, struck through (section 7.4). A row
 * the replay left out has no running balance, and that null is all it means. A row that went below
 * zero keeps its figure and gains a note: imported history will have such rows (section 14), and a
 * card that refuses to show them hides the very defects it is there to report.
 *
 * The date is the reader's own calendar day, formatted from local components. `occurredAt` is NOT
 * always UTC midnight: `movementBody.instantFor` sends today's movement as the instant it was
 * entered, so slicing the ISO string dates a 01:00 Nairobi entry on the previous day. A back-dated
 * row is noon UTC, which is the same calendar day in every timezone this product is sold in, so the
 * local day is right for both shapes. Not `toLocaleDateString`: an Arabic locale answers in Eastern
 * Arabic-Indic digits, which section 12 forbids.
 */
export interface CardTableProps {
  rows: CardRow[];
  locale: LocaleValue;
  /**
   * Names a row's project, for the consolidated card only. The combined running balance is what
   * makes this necessary: without it, one item held at three sites reads as three times the rows of
   * one site. Absent for a card scoped to one project, where the column would repeat the filter.
   */
  projectName?: (projectId: string) => string;
}

export function CardTable({ rows, locale, projectName }: CardTableProps) {
  const { t } = useTranslation('movements');
  const th = 'whitespace-nowrap px-3 py-2 text-start text-xs font-semibold text-slate-600';
  const td = 'px-3 py-2 text-start align-top tabular-nums';

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[40rem] text-sm">
        <caption className="sr-only">{t('card.ledger')}</caption>
        <thead className="bg-slate-50">
          <tr>
            <th scope="col" className={th}>{t('card.date')}</th>
            {projectName && <th scope="col" className={th}>{t('card.project')}</th>}
            <th scope="col" className={th}>{t('card.type')}</th>
            <th scope="col" className={th}>{t('card.in')}</th>
            <th scope="col" className={th}>{t('card.out')}</th>
            <th scope="col" className={th}>{t('card.unitCost')}</th>
            <th scope="col" className={th}>{t('card.total')}</th>
            <th scope="col" className={th}>{t('card.runningQty')}</th>
            <th scope="col" className={th}>{t('card.runningValue')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => {
            const qty = formatQty(row.qty, locale);
            return (
              <tr key={row.id} className={row.voided ? 'text-slate-400 line-through' : 'text-slate-800'}>
                <td className={td}>{localDay(new Date(row.occurredAt))}</td>
                {/* A project name is user data of unknown direction, so it is isolated as AppHeader isolates a company name. */}
                {projectName && <td className={td}><bdi>{projectName(row.projectId)}</bdi></td>}
                <td className={td}>
                  <div className="space-y-1">
                    <span className="block">{t(`types.${row.type}`)}</span>
                    {/* Inline-block badges: a parent's line-through is not drawn through them, and they are what explains it. */}
                    <span className="flex flex-wrap gap-1">
                      {row.voided && <Badge tone="slate">{t('card.voided')}</Badge>}
                      {!row.inBalance && <Badge tone="slate">{t('card.notCounted')}</Badge>}
                      {row.negative && <Badge tone="amber">{t('card.negative')}</Badge>}
                      {row.pricePending && <Badge tone="amber">{t('card.pricePending')}</Badge>}
                    </span>
                  </div>
                </td>
                <td className={td} data-cell={row.direction === 'IN' ? 'qty' : undefined}>{row.direction === 'IN' ? qty : ''}</td>
                <td className={td} data-cell={row.direction === 'OUT' ? 'qty' : undefined}>{row.direction === 'OUT' ? qty : ''}</td>
                <td className={td}>{row.unitCost === null ? DASH : formatMoney(row.unitCost, locale)}</td>
                <td className={td}>{row.totalValue === null ? DASH : formatMoney(row.totalValue, locale)}</td>
                <td className={td} data-testid="running-qty">{row.runningBalance ? formatQty(row.runningBalance.qty, locale) : DASH}</td>
                <td className={td} data-testid="running-value">{row.runningBalance ? formatMoney(row.runningBalance.value, locale) : DASH}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
