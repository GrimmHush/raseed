import { useTranslation } from 'react-i18next';
import { CloudOff, FileBarChart, Truck } from 'lucide-react';
import { formatInt, formatQty, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import { MovementTypeBadge } from './ui/MovementTypeBadge';

/** A sample day at one store, newest first: each row ends at the running balance, the first at what is on hand. */
const LEDGER: { type: MovementTypeValue; qty: number; balance: number }[] = [
  { type: 'RETURN_FROM_SITE', qty: 40, balance: 1240 },
  { type: 'ISSUE', qty: 300, balance: 1200 },
  { type: 'RECEIPT', qty: 800, balance: 1500 },
];
const PROMISES = [
  { key: 'offline', icon: CloudOff },
  { key: 'transfers', icon: Truck },
  { key: 'reports', icon: FileBarChart },
] as const;

/**
 * M33: beside the signed-out forms, from lg up: what the product keeps, drawn from its own kit with sample figures. A
 * picture, so hidden from assistive technology, and a chunk of its own: the form never waits for it.
 */
export function AuthPanel() {
  const { t, i18n } = useTranslation(['landing', 'common']);
  const locale = i18n.language as LocaleValue;
  return (
    <div aria-hidden="true" className="flex h-full flex-col justify-between gap-12 p-12 xl:p-16">
      <p className="max-w-lg text-balance text-4xl font-semibold leading-tight tracking-tight text-white xl:text-5xl xl:leading-tight rtl:leading-snug rtl:tracking-normal">
        {t('common:app.tagline')}
      </p>
      <div className="w-full max-w-lg animate-rise rounded-card bg-white p-7 shadow-raised">
        <p className="text-md font-semibold text-ink">{t('landing:preview.itemName')}</p>
        <p className="mt-4 text-sm text-ink-muted">{t('landing:preview.onHand')}</p>
        <p className="mt-1 text-5xl font-semibold tracking-tight text-ink tabular-nums rtl:tracking-normal">
          {formatInt(LEDGER[0]!.balance, locale)} <span className="text-lg font-normal tracking-normal text-ink-muted">{t('landing:preview.unit')}</span>
        </p>
        <ul className="mt-6 divide-y divide-slate-200 border-t border-slate-200">
          {LEDGER.map((row) => (
            <li key={row.type} className="grid grid-cols-[1fr_auto_5rem] items-center gap-4 py-3 text-md tabular-nums">
              <span><MovementTypeBadge type={row.type} /></span>
              <span className="text-ink-muted">{formatQty(row.qty, locale)}</span>
              <span className="text-end font-semibold text-ink">{formatQty(row.balance, locale)}</span>
            </li>
          ))}
        </ul>
      </div>
      <ul className="flex flex-wrap gap-x-8 gap-y-3 text-md text-brand-100">
        {PROMISES.map(({ key, icon: Icon }) => (
          <li key={key} className="flex items-center gap-2.5">
            <Icon className="h-5 w-5 shrink-0 text-brand-300" />
            {t(`landing:features.${key}.title`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
