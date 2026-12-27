/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { PlatformAuditEntry, PlatformAuditList } from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { PageHeader } from '../components/ui/PageHeader';
import { STACK_FULL, STACK_HIDE, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_THEAD, STACK_TR, TABLE, TH } from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { platformFetch } from './platformClient';

/** What someone was refused: shown in red. */
const REFUSED = new Set<string>(['PLATFORM_SIGN_IN_FAILED', 'PLATFORM_SIGN_IN_LOCKED', 'PLATFORM_MFA_FAILED']);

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
    <>
      <PageHeader title={t('platform:audit.title')} subtitle={t('platform:audit.hint')} />
      {error && <Alert>{error}</Alert>}
      {!items && !error && <LoadingStatus rows={8} />}
      {items && items.length === 0 && <Card><EmptyState title={t('platform:audit.empty')} /></Card>}
      {items && items.length > 0 && (
        <TableWrap label={t('platform:audit.title')} className="rounded-card bg-card shadow-card">
          <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
            <caption className="sr-only">{t('platform:audit.title')}</caption>
            <thead role="rowgroup" className={STACK_THEAD}>
              <tr role="row">
                <th role="columnheader" scope="col" className={TH}>{t('platform:audit.col.time')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('platform:audit.col.action')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('platform:audit.col.company')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('platform:audit.col.admin')}</th>
                <th role="columnheader" scope="col" className={TH}>{t('platform:audit.col.ip')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className={STACK_TBODY}>
              {items.map((row) => (
                <tr key={row.id} role="row" className={`${STACK_TR} !gap-y-1.5`}>
                  <td role="cell" className={`${STACK_TD} whitespace-nowrap tabular-nums text-ink-muted`}><bdi>{localTime(row.at)}</bdi></td>
                  {/* The card's first line on a phone; a refused sign-in is the one an operator looks for. */}
                  <td role="cell" className={`${STACK_TD} ${STACK_FULL} order-first font-semibold sm:order-none ${REFUSED.has(row.action) ? 'text-danger-700' : ''}`}>{t(`platform:audit.actions.${row.action}`, { defaultValue: row.action })}</td>
                  <td role="cell" className={row.companyId === null ? `${STACK_TD} ${STACK_HIDE}` : STACK_TD}>
                    {row.companyId !== null && row.companyName !== null && (
                      <Link to={`/platform/companies/${row.companyId}`} className="font-semibold text-brand-700 hover:underline"><bdi>{row.companyName}</bdi></Link>
                    )}
                    {row.companyId !== null && row.companyName === null && <bdi className="break-words text-ink-muted">{row.companyId}</bdi>}
                  </td>
                  <td role="cell" className={`${STACK_TD} ${STACK_HIDE}`}>{row.admin ? <bdi>{row.admin.name}</bdi> : <span className="text-ink-muted">{t('platform:audit.unknownAdmin')}</span>}</td>
                  <td role="cell" className={`${STACK_TD} tabular-nums text-ink-muted ${row.ip ? '' : STACK_HIDE}`}><bdi>{row.ip}</bdi></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {cursor && (
        <Button
          variant="secondary"
          loading={more}
          onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}
        >
          {t('platform:audit.more')}
        </Button>
      )}
    </>
  );
}
