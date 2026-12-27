/* Explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, formatInt, PAGE_LIMIT_DEFAULT, Role, type AssetPage, type LocaleValue, type RoleValue } from '@raseed/shared';
import { useApi, type Asset } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { AssetFormDialog, InactiveBadge } from '../components/AssetDialogs';
import { Alert } from '../components/ui/Alert';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Money } from '../components/ui/Figures';
import { PageHeader } from '../components/ui/PageHeader';
import { cellLabel } from '../components/ui/cellLabel';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD_STICKY, STACK_TR_THREE, TABLE, TH, TH_NUM,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';

/**
 * Assets (HANDOVER 7.7, D-028): company-wide equipment. Total, assigned, lost, available and value are
 * the server figures shown as given; this screen does no arithmetic on them. Every role reads, but a STOREKEEPER or
 * ACCOUNTANT reads their home project's share only (O4, D-107): the server sends no available or value for them, and
 * those columns are not drawn.
 */
export function Assets() {
  const { t, i18n } = useTranslation(['assets', 'common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // M15 Task 13 (C12, D-129): the list is read a page at a time, newest first; null once the last page is in.
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const canWrite = session?.user.role === Role.STORES_MANAGER;
  const projectScoped = session !== null && !COMPANY_WIDE_ROLES.includes(session.user.role as RoleValue);
  // Only the latest read may set state: a slower, superseded response is dropped.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const page = asPage(await api.listAssetPage({ limit: PAGE_LIMIT_DEFAULT }));
      if (mine !== latest.current) return;
      setAssets(page.assets);
      setCursor(page.nextCursor);
      setLoadError(null);
      setMoreError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setAssets(null);
      setLoadError(forError(failure));
    }
  }, [api, forError]);

  // The next page, appended. A reload started meanwhile wins: this answer is then dropped.
  const loadMore = useCallback(async () => {
    if (cursor === null) return;
    const mine = ++latest.current;
    setLoadingMore(true);
    try {
      const page = asPage(await api.listAssetPage({ limit: PAGE_LIMIT_DEFAULT, cursor }));
      if (mine !== latest.current) return;
      setAssets((current) => [...(current ?? []), ...page.assets]);
      setCursor(page.nextCursor);
      setMoreError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setMoreError(forError(failure));
    } finally {
      setLoadingMore(false);
    }
  }, [api, cursor, forError]);
  const signedIn = session !== null;
  useEffect(() => { if (signedIn) void load(); }, [load, signedIn]);

  if (!session) return null;
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  const loading = assets === null && loadError === null;
  // Drawn from what the server sent, not from the role: a figure it did not send is never shown as 0.
  const fullFigures = assets !== null && assets.some((a) => a.availableQty !== null && a.value !== null);
  return (
    <AppShell>
      <Page width="data" busy={loading}>
        <PageHeader
          title={t('assets:title')}
          subtitle={t(projectScoped ? 'assets:introProject' : 'assets:intro')}
          actions={canWrite && <Button writes className="min-h-11" onClick={() => setCreating(true)}>{t('assets:form.new')}</Button>}
        />
        {canWrite && <ReadOnlyReason />}
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {loading && <LoadingStatus />}
        {assets && assets.length === 0 && (
          <Card>
            <EmptyState
              title={t(projectScoped ? 'assets:emptyProject' : 'assets:empty')}
              body={t(canWrite ? 'assets:emptyNext' : 'assets:emptyAsk')}
              action={canWrite && <Button writes className="min-h-11" onClick={() => setCreating(true)}>{t('assets:form.new')}</Button>}
            />
          </Card>
        )}
        {assets && assets.length > 0 && (
          <Card className="!p-0">
            {/* Explicit roles: display:block on table parts drops their semantics in Safari (as on the item list, M21). */}
            <TableWrap label={t('assets:title')} sticky>
              <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
                <caption className="sr-only">{t('assets:title')}</caption>
                <thead role="rowgroup" className={STACK_THEAD_STICKY}>
                  <tr role="row">
                    <th role="columnheader" scope="col" className={TH}>{t('assets:name')}</th>
                    <th role="columnheader" scope="col" className={TH}>{t('assets:category')}</th>
                    <th role="columnheader" scope="col" className={TH_NUM}>{t('assets:total')}</th>
                    <th role="columnheader" scope="col" className={TH_NUM}>{t('assets:assigned')}</th>
                    <th role="columnheader" scope="col" className={TH_NUM}>{t('assets:lost')}</th>
                    {fullFigures && <th role="columnheader" scope="col" className={TH_NUM}>{t('assets:available')}</th>}
                    <th role="columnheader" scope="col" className={TH_NUM}>{t('assets:unitPrice')}</th>
                    {fullFigures && <th role="columnheader" scope="col" className={TH_NUM}>{t('assets:value')}</th>}
                  </tr>
                </thead>
                <tbody role="rowgroup" className={STACK_TBODY}>
                  {assets.map((a) => (
                    <tr role="row" key={a.id} data-testid="asset-row" className={STACK_TR_THREE}>
                      <th role="rowheader" scope="row" className={`${STACK_TD} ${STACK_FULL} text-start font-medium`}>
                        <Link className="text-brand-700 underline" to={`/assets/${a.id}`}><bdi>{a.name}</bdi></Link>
                        {!a.active && <> <InactiveBadge /></>}
                      </th>
                      <td role="cell" className={`${STACK_TD} ${STACK_HIDE}`}>{a.category ? <bdi>{a.category}</bdi> : ''}</td>
                      <td role="cell" className={`${STACK_TD_NUM} ${STACK_LABEL}`} {...cellLabel(t('assets:total'))}>{formatInt(a.totalQty, locale)}</td>
                      <td role="cell" className={`${STACK_TD_NUM} ${STACK_LABEL}`} {...cellLabel(t('assets:assigned'))}>{formatInt(a.outstandingQty, locale)}</td>
                      {/* The card shows lost only when it has no available figure to show instead. */}
                      <td role="cell" className={fullFigures ? `${STACK_TD_NUM} ${STACK_HIDE}` : `${STACK_TD_NUM} ${STACK_LABEL}`} {...(fullFigures ? {} : cellLabel(t('assets:lost')))}>{formatInt(a.lostQty, locale)}</td>
                      {fullFigures && (
                        <td role="cell" className={`${STACK_TD_NUM} ${STACK_LABEL}`} {...cellLabel(t('assets:available'))}>{a.availableQty !== null ? formatInt(a.availableQty, locale) : ''}</td>
                      )}
                      <td role="cell" className={`${STACK_TD_NUM} ${STACK_HIDE}`}><Money value={a.unitPrice} /></td>
                      {fullFigures && <td role="cell" className={`${STACK_TD_NUM} ${STACK_HIDE}`}><Money value={a.value} empty="" /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        )}
        {moreError && <Alert>{moreError}</Alert>}
        {assets && cursor && (
          <Button variant="secondary" className="min-h-11" loading={loadingMore} onClick={() => void loadMore()}>{t('assets:loadMore')}</Button>
        )}
        {creating && <AssetFormDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); void load(); }} />}
      </Page>
    </AppShell>
  );
}

/**
 * M15 Task 13 fix round 1 (M6): an API from before paging ignores `limit` and answers the bare array of every asset.
 * Read that as one last page, so a web build that reaches an older server still shows the list.
 */
function asPage(answer: AssetPage | Asset[]): AssetPage {
  return Array.isArray(answer) ? { assets: answer, nextCursor: null } : answer;
}
