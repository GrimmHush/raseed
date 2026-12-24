import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  DEFAULT_TIMEZONE,
  dayInZone,
  formatInt,
  PAGE_LIMIT_DEFAULT,
  type LocaleValue,
  type PlatformCompanyPage,
  type PlatformCompanyRow,
  type PlatformUnmatchedEvents,
} from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { isolateValues } from '../components/isolateName';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { TableWrap } from '../components/ui/TableWrap';
import { platformFetch } from './platformClient';
import { usePlatformLoad } from './usePlatformLoad';

const th = 'p-2 text-start font-semibold text-ink-muted';
const td = 'p-2 align-top';
/** Money aligns to the end, header and cell, so the column's figures line up in both directions. */
const thMoney = 'p-2 text-end font-semibold text-ink-muted';
const tdMoney = `${td} text-end tabular-nums`;

function exportState(row: PlatformCompanyRow): 'used' | 'requested' | 'none' {
  if (row.exportUsed) return 'used';
  return row.exportRequestedAt ? 'requested' : 'none';
}

/**
 * The companies list (with each resolved status), newest first and a page at a time with "Load more" (M15 Task 13,
 * C12, D-129), and below it the platform-wide unmatched webhook events (T6-c).
 */
export function Companies() {
  const { t, i18n } = useTranslation(['platform', 'common']);
  const locale = i18n.language as LocaleValue;
  const companies = useCompanyPages();
  const events = usePlatformLoad<PlatformUnmatchedEvents>('/platform/payment-events/unmatched');
  const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
  const kes = (amount: number) => t('platform:kes', { amount: formatInt(amount, locale) });

  return (
    <>
      <section aria-labelledby="companies-title" className="space-y-3">
        <h1 id="companies-title" className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('platform:companies.title')}</h1>
        {companies.error && <Alert>{companies.error}</Alert>}
        {companies.items && companies.items.length === 0 && <p className="text-sm text-ink-muted">{t('platform:companies.empty')}</p>}
        {companies.items && companies.items.length > 0 && (
          <TableWrap label={t('platform:companies.title')} className="rounded-card border border-slate-200 bg-white">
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
                {companies.items.map((c) => {
                  const ends = c.trialEndsAt ?? c.periodEndsAt;
                  return (
                    <tr key={c.id} className="border-b border-slate-100 last:border-0">
                      <td className={td}>
                        <Link to={`/platform/companies/${c.id}`} className="font-semibold text-brand-700 underline"><bdi>{c.name}</bdi></Link>
                      </td>
                      <td className={td}>
                        {c.status ? t(`platform:status.${c.status}`) : t('platform:status.none')}
                        {/* O1 (M17-q): a scheduled cancel, still ACTIVE until its date. */}
                        {c.status === 'ACTIVE' && c.cancelsAt && (
                          <span data-testid="cancels-on" className="block text-xs text-ink-subtle">
                            {isolateValues(t, 'platform:companies.cancelsOn', { date: <bdi className="tabular-nums">{day(c.cancelsAt)}</bdi> })}
                          </span>
                        )}
                      </td>
                      <td className={td}>
                        {c.planId ?? t('platform:none')}
                        {c.interval && <span className="text-ink-subtle"> · {t(`platform:interval.${c.interval}`)}</span>}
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
        {companies.cursor && (
          <Button variant="ghost" loading={companies.loadingMore} onClick={companies.loadMore}>
            {t('platform:companies.more')}
          </Button>
        )}
      </section>

      <section aria-labelledby="events-title" className="space-y-3">
        <h2 id="events-title" className="text-xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('platform:events.title')}</h2>
        <p className="text-sm text-ink-muted">{t('platform:events.hint')}</p>
        {events.error && <Alert>{events.error}</Alert>}
        {events.data && events.data.events.length === 0 && <p className="text-sm text-ink-muted">{t('platform:events.empty')}</p>}
        {events.data && events.data.events.length > 0 && (
          <TableWrap label={t('platform:events.title')} className="rounded-card border border-slate-200 bg-white">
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

/** `GET /platform/companies` a page at a time: the first on mount, the next appended on `loadMore`. Only the newest request writes. */
function useCompanyPages() {
  const { forError } = useErrorText();
  const [items, setItems] = useState<PlatformCompanyRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (after?: string) => {
    const mine = ++latest.current;
    try {
      const query = `?limit=${PAGE_LIMIT_DEFAULT}${after ? `&cursor=${encodeURIComponent(after)}` : ''}`;
      const page = await platformFetch<PlatformCompanyPage>(`/platform/companies${query}`);
      if (mine !== latest.current) return;
      setItems((current) => (after && current ? [...current, ...page.companies] : page.companies));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setError(forError(failure));
    }
  }, [forError]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(() => {
    if (cursor === null) return;
    setLoadingMore(true);
    void load(cursor).finally(() => setLoadingMore(false));
  }, [cursor, load]);

  return { items, cursor, error, loadingMore, loadMore };
}
