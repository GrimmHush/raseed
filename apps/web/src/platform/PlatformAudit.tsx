import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { PlatformAuditEntry, PlatformAuditList } from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { TableWrap } from '../components/ui/TableWrap';
import { Button } from '../components/ui/Button';
import { platformFetch } from './platformClient';

const th = 'p-2 text-start font-semibold text-ink-muted';
const td = 'p-2 align-top';

/**
 * An instant as `YYYY-MM-DD HH:mm` in `timeZone` (the browser's own when omitted). Built from parts, so the digits
 * are Western in both languages and the order is the same in Arabic and English.
 */
export function localTime(iso: string, timeZone?: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/**
 * M10 Task 5 (gap 12): the platform realm's own trail -- sign-ins, failed sign-ins and console actions -- newest
 * first, with "Load more". An action code with no label is shown as the code, so a newer API never leaves a blank.
 */
export function PlatformAudit() {
  const { t } = useTranslation(['platform', 'common']);
  const { forError } = useErrorText();
  const [items, setItems] = useState<PlatformAuditEntry[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  // Only the newest request may write state.
  const latest = useRef(0);

  const load = useCallback(async (after?: string) => {
    const mine = ++latest.current;
    try {
      const page = await platformFetch<PlatformAuditList>(`/platform/audit${after ? `?cursor=${encodeURIComponent(after)}` : ''}`);
      if (mine !== latest.current) return;
      setItems((current) => (after && current ? [...current, ...page.items] : page.items));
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

  return (
    <section aria-labelledby="audit-title" className="space-y-3">
      <h1 id="audit-title" className="text-3xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('platform:audit.title')}</h1>
      <p className="text-sm text-ink-muted">{t('platform:audit.hint')}</p>
      {error && <Alert>{error}</Alert>}
      {!items && !error && <p className="text-sm text-ink-muted">{t('platform:loading')}</p>}
      {items && items.length === 0 && <p className="text-sm text-ink-muted">{t('platform:audit.empty')}</p>}
      {items && items.length > 0 && (
        <TableWrap label={t('platform:audit.title')} className="rounded-card border border-slate-200 bg-white">
          <table aria-labelledby="audit-title" className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                <th scope="col" className={th}>{t('platform:audit.col.time')}</th>
                <th scope="col" className={th}>{t('platform:audit.col.admin')}</th>
                <th scope="col" className={th}>{t('platform:audit.col.action')}</th>
                <th scope="col" className={th}>{t('platform:audit.col.company')}</th>
                <th scope="col" className={th}>{t('platform:audit.col.ip')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} className="border-b border-slate-100 last:border-0">
                  <td className={`${td} whitespace-nowrap tabular-nums`}><bdi>{localTime(row.at)}</bdi></td>
                  <td className={td}>{row.admin ? <bdi>{row.admin.name}</bdi> : <span className="text-ink-subtle">{t('platform:audit.unknownAdmin')}</span>}</td>
                  <td className={td}>{t(`platform:audit.actions.${row.action}`, { defaultValue: row.action })}</td>
                  <td className={td}>
                    {row.companyId === null && t('platform:none')}
                    {row.companyId !== null && row.companyName !== null && (
                      <Link to={`/platform/companies/${row.companyId}`} className="font-semibold text-brand-700 underline"><bdi>{row.companyName}</bdi></Link>
                    )}
                    {row.companyId !== null && row.companyName === null && <bdi className="text-ink-subtle">{row.companyId}</bdi>}
                  </td>
                  <td className={`${td} tabular-nums`} dir="ltr">{row.ip ?? t('platform:none')}</td>{/* logical-css-ignore: IP addresses are direction-fixed */}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {cursor && (
        <Button
          variant="ghost"
          loading={more}
          onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}
        >
          {t('platform:audit.more')}
        </Button>
      )}
    </section>
  );
}
