import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  DEFAULT_TIMEZONE,
  dayInZone,
  formatInt,
  type LocaleValue,
  type PlatformCompanyList,
  type PlatformCompanyRow,
  type PlatformUnmatchedEvents,
} from '@raseed/shared';
import { Alert } from '../components/ui/Alert';
import { TableWrap } from '../components/ui/TableWrap';
import { usePlatformLoad } from './usePlatformLoad';

const th = 'p-2 text-start font-semibold text-slate-600';
const td = 'p-2 align-top';
/** Money aligns to the end, header and cell, so the column's figures line up in both directions. */
const thMoney = 'p-2 text-end font-semibold text-slate-600';
const tdMoney = `${td} text-end tabular-nums`;

function exportState(row: PlatformCompanyRow): 'used' | 'requested' | 'none' {
  if (row.exportUsed) return 'used';
  return row.exportRequestedAt ? 'requested' : 'none';
}

/** The companies list (with each resolved status) and, below it, the platform-wide unmatched webhook events (T6-c). */
export function Companies() {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const companies = usePlatformLoad<PlatformCompanyList>('/platform/companies');
  const events = usePlatformLoad<PlatformUnmatchedEvents>('/platform/payment-events/unmatched');
  const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
  const kes = (amount: number) => t('platform:kes', { amount: formatInt(amount, locale) });

  return (
    <>
      <section aria-labelledby="companies-title" className="space-y-3">
        <h1 id="companies-title" className="text-xl font-bold text-slate-900">{t('platform:companies.title')}</h1>
        {companies.error && <Alert>{companies.error}</Alert>}
        {companies.data && companies.data.companies.length === 0 && <p className="text-sm text-slate-600">{t('platform:companies.empty')}</p>}
        {companies.data && companies.data.companies.length > 0 && (
          <TableWrap label={t('platform:companies.title')} className="rounded-xl border border-slate-200 bg-white">
            <table aria-labelledby="companies-title" className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  <th scope="col" className={th}>{t('platform:companies.col.name')}</th>
                  <th scope="col" className={th}>{t('platform:companies.col.status')}</th>
                  <th scope="col" className={th}>{t('platform:companies.col.plan')}</th>
                  <th scope="col" className={th}>{t('platform:companies.col.endsAt')}</th>
                  <th scope="col" className={th}>{t('platform:companies.col.daysLeft')}</th>
                  <th scope="col" className={thMoney}>{t('platform:companies.col.open')}</th>
                  <th scope="col" className={th}>{t('platform:companies.col.export')}</th>
                </tr>
              </thead>
              <tbody>
                {companies.data.companies.map((c) => {
                  const ends = c.trialEndsAt ?? c.periodEndsAt;
                  return (
                    <tr key={c.id} className="border-b border-slate-100 last:border-0">
                      <td className={td}>
                        <Link to={`/platform/companies/${c.id}`} className="font-semibold text-brand-700 underline"><bdi>{c.name}</bdi></Link>
                      </td>
                      <td className={td}>{c.status ? t(`platform:status.${c.status}`) : t('platform:status.none')}</td>
                      <td className={td}>
                        {c.planId ?? t('platform:none')}
                        {c.interval && <span className="text-slate-500"> · {t(`platform:interval.${c.interval}`)}</span>}
                      </td>
                      <td className={`${td} tabular-nums`}>{ends ? day(ends) : t('platform:none')}</td>
                      <td className={`${td} tabular-nums`}>{c.daysLeft === null ? t('platform:none') : t('platform:companies.daysLeft', { count: c.daysLeft })}</td>
                      <td className={tdMoney}>{kes(c.openInvoiceTotalKes)}</td>
                      <td className={td}>{t(`platform:export.${exportState(c)}`)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      <section aria-labelledby="events-title" className="space-y-3">
        <h2 id="events-title" className="text-lg font-bold text-slate-900">{t('platform:events.title')}</h2>
        <p className="text-sm text-slate-600">{t('platform:events.hint')}</p>
        {events.error && <Alert>{events.error}</Alert>}
        {events.data && events.data.events.length === 0 && <p className="text-sm text-slate-600">{t('platform:events.empty')}</p>}
        {events.data && events.data.events.length > 0 && (
          <TableWrap label={t('platform:events.title')} className="rounded-xl border border-slate-200 bg-white">
            <table aria-labelledby="events-title" className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  <th scope="col" className={th}>{t('platform:events.col.received')}</th>
                  <th scope="col" className={th}>{t('platform:events.col.provider')}</th>
                  <th scope="col" className={th}>{t('platform:events.col.eventId')}</th>
                  <th scope="col" className={th}>{t('platform:events.col.reference')}</th>
                  <th scope="col" className={th}>{t('platform:events.col.outcome')}</th>
                </tr>
              </thead>
              <tbody>
                {events.data.events.map((e) => (
                  <tr key={`${e.provider}:${e.eventId}`} className="border-b border-slate-100 last:border-0">
                    <td className={`${td} tabular-nums`}>{day(e.receivedAt)}</td>
                    <td className={td}>{e.provider}</td>
                    <td className={td} dir="ltr">{e.eventId}</td>{/* logical-css-ignore: provider ids are direction-fixed */}
                    <td className={td} dir="ltr">{e.reference ?? t('platform:none')}</td>{/* logical-css-ignore: provider references are direction-fixed */}
                    <td className={td}>{e.outcome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </>
  );
}
