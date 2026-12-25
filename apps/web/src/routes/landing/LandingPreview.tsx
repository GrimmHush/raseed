import { ArrowLeftRight, Bell, FileBarChart, LayoutDashboard, Package, Truck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatInt, formatQty, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import { BrandMark } from '../../components/shell/BrandMark';
import { Badge } from '../../components/ui/Badge';
import { Money } from '../../components/ui/Figures';
import { MovementTypeBadge } from '../../components/ui/MovementTypeBadge';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../../components/ui/table';

/** Sample ledger, oldest first. The quantity column drops below sm: at 320 px the badge and balance alone fill the card. Each row ends at the running balance; the last one is the hero's 1,240 items. */
const ROWS: { type: MovementTypeValue; qty: number; balance: number }[] = [
  { type: 'RECEIPT', qty: 800, balance: 1500 },
  { type: 'ISSUE', qty: 300, balance: 1200 },
  { type: 'RETURN_FROM_SITE', qty: 40, balance: 1240 },
];
/** The product's own sidebar, as icons. */
const RAIL = [LayoutDashboard, Package, ArrowLeftRight, Truck, Bell, FileBarChart];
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
    <div className="mt-14 w-full min-w-0 max-w-5xl overflow-hidden rounded-t-card border border-b-0 border-slate-200 bg-white text-start shadow-raised md:mt-20">
      <div aria-hidden="true" className="flex">
        <div className="hidden w-20 shrink-0 flex-col items-center gap-5 border-e border-slate-200 py-6 text-ink-muted sm:flex">
          <BrandMark className="h-9" />
          {RAIL.map((Icon, index) => (
            <span key={index} className={`rounded-control p-2.5 ${index === 1 ? 'bg-brand-50 text-brand-700' : ''}`}><Icon className="h-5 w-5" /></span>
          ))}
        </div>
        <div className="min-w-0 flex-1 bg-surface p-4 sm:p-7">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xl font-semibold text-ink sm:text-2xl">{t('preview.itemName')}</span>
            <Badge tone="neutral">{SAMPLE_CODE}</Badge>
          </div>
          <dl className="mt-5 grid overflow-hidden rounded-card bg-white sm:grid-cols-2">
            <div className="bg-brand-700 p-5 text-white">
              <dt className="text-sm text-brand-100">{t('preview.onHand')}</dt>
              <dd className="mt-1 whitespace-nowrap text-4xl font-semibold tracking-tight rtl:tracking-normal">
                {formatInt(ON_HAND, locale)} <span className="text-lg font-normal tracking-normal">{t('preview.unit')}</span>
              </dd>
            </div>
            <div className="p-5">
              <dt className="text-sm text-ink-muted">{t('preview.value')}</dt>
              <dd className="mt-1 whitespace-nowrap text-4xl font-semibold tracking-tight text-ink rtl:tracking-normal"><Money value={ON_HAND * UNIT_PRICE} /></dd>
            </div>
          </dl>
          <div className="mt-4 rounded-t-card bg-white px-2 pt-2 sm:px-5">
        <table className={`${TABLE}`}>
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
        </div>
      </div>
    </div>
  );
}
