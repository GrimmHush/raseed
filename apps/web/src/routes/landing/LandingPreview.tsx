import { useTranslation } from 'react-i18next';
import { formatInt, formatQty, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Money } from '../../components/ui/Figures';
import { MovementTypeBadge } from '../../components/ui/MovementTypeBadge';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../../components/ui/table';

/** Sample ledger, oldest first. The quantity column drops below sm: at 320 px the badge and balance alone fill the card. Each row ends at the running balance; the last one is the hero's 1,240 items. */
const ROWS: { type: MovementTypeValue; qty: number; balance: number }[] = [
  { type: 'RECEIPT', qty: 800, balance: 1500 },
  { type: 'ISSUE', qty: 300, balance: 1200 },
  { type: 'RETURN_FROM_SITE', qty: 40, balance: 1240 },
];
const SAMPLE_CODE = 'CEM-001';
const ON_HAND = 1240;
const UNIT_PRICE = 3.1;

/**
 * A static look at the item card, drawn from the app's own kit so it cannot drift from the product:
 * decorative (aria-hidden), no fetch, sample figures only. No currency symbol: the landing quotes USD only.
 */
export function LandingPreview() {
  const { t, i18n } = useTranslation('landing');
  const locale = i18n.language as LocaleValue;
  return (
    <Card className="min-w-0 overflow-hidden rounded-b-none text-ink shadow-raised">
      <div aria-hidden="true">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">{SAMPLE_CODE}</Badge>
          <span className="text-base font-semibold text-ink">{t('preview.itemName')}</span>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-2">
          <div className="rounded-control bg-surface p-2.5">
            <dt className="text-xs text-ink-subtle">{t('preview.onHand')}</dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold text-ink">
              {formatInt(ON_HAND, locale)} {t('preview.unit')}
            </dd>
          </div>
          <div className="rounded-control bg-surface p-2.5">
            <dt className="text-xs text-ink-subtle">{t('preview.value')}</dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold text-ink"><Money value={ON_HAND * UNIT_PRICE} /></dd>
          </div>
        </dl>
        <table className={`${TABLE} mt-3`}>
          <thead>
            <tr>
              <th scope="col" className={TH}>{t('preview.colType')}</th>
              <th scope="col" className={`${TH_NUM} hidden sm:table-cell`}>{t('preview.colQty')}</th>
              <th scope="col" className={TH_NUM}>{t('preview.colBalance')}</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.type}>
                <td className={TD}><MovementTypeBadge type={row.type} /></td>
                <td className={`${TD_NUM} hidden sm:table-cell`}>{formatQty(row.qty, locale)}</td>
                <td className={`${TD_NUM} font-semibold`}>{formatQty(row.balance, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
