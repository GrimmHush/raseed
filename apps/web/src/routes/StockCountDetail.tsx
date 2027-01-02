import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { dayInZone, formatInt, MovementDirection, StockCountStatus, type LocaleValue, type StockCountLine, type StockCountView } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { focusMainHeading } from '../components/RouteFocus';
import { AppShell } from '../components/shell/AppShell';
import { CountReview } from '../components/stock-count/CountReview';
import { CountSheet } from '../components/stock-count/CountSheet';
import { CountStatusBadge } from '../components/stock-count/CountStatusBadge';
import { LeftCounts, OutOfReach } from '../components/stock-count/LeftCounts';
import { DifferencesTable } from '../components/stock-count/DifferencesTable';
import { usePaper } from '../components/stock-count/paper';
import { timed } from '../components/stock-count/serverClock';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Page } from '../components/ui/Page';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import { RetryButton } from '../components/ui/RetryButton';
import { useDownload } from '../components/useDownload';
import { keptCounts } from '../offline/keptCounts';

/** The view with these lines as the server now has them: an answer that arrives late never undoes a newer one. */
function withLines(view: StockCountView, next: readonly StockCountLine[]): StockCountView {
  const byId = new Map(view.lines.map((line) => [line.id, line]));
  for (const line of next) if (line.version >= (byId.get(line.id)?.version ?? 0)) byId.set(line.id, line);
  const lines = [...byId.values()];
  return { ...view, lines, total: lines.length, counted: lines.filter((line) => line.countedQty !== null).length };
}

/**
 * One stock count (D-243): the sheet to count on, the stores manager's review, and the result once it is posted. Online
 * only. What the reader may do is the server's verdict (`canCount`, `canPost`, `canCancel`).
 */
export function StockCountDetail() {
  const { id = '' } = useParams();
  const userId = useAuth().session?.user.id;
  // Another count, or another user, is a page of its own: a paper sheet's time above all does not go over to it.
  return <CountPage key={`${userId}.${id}`} id={id} userId={userId} />;
}

function CountPage({ id, userId }: { id: string; userId: string | undefined }) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const timeZone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const download = useDownload();
  const [view, setView] = useState<StockCountView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The server does not let this user read it (any more). */
  const [refused, setRefused] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  // Kept here and on the device, so that neither the review nor a closed page dates the rest of the paper now.
  const [paper, setPaper] = usePaper(userId, id);
  const [asking, setAsking] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await timed(() => api.getStockCount(id)));
      setError(null);
    } catch (failure) {
      setError(forError(failure));
      setRefused(failure instanceof ApiError && (failure.status === 403 || failure.status === 404));
    }
  }, [api, forError, id]);
  useEffect(() => { void load(); }, [load]);
  const ended = view !== null && view.status !== StockCountStatus.OPEN;
  useEffect(() => { if (ended && userId) keptCounts.setPaper(userId, id, null); }, [ended, id, userId]);

  const onLines = useCallback((lines: StockCountLine[]) => setView((now) => now && withLines(now, lines)), []);
  // Posted or cancelled by someone else, or the project archived: the page shows what is true now, and why.
  const onClosed = useCallback((failure: unknown) => {
    setReviewing(false);
    void load().then(() => setError(forError(failure)));
  }, [forError, load]);

  // The sheet, the review and the result take each other's place: the focus goes to the new heading, not to <body>.
  const stage = reviewing ? 'review' : view?.status;
  const before = useRef(stage);
  useEffect(() => {
    if (before.current !== undefined && before.current !== stage) focusMainHeading();
    before.current = stage;
  }, [stage]);

  async function cancel() {
    setCancelling(true);
    try {
      setView(await api.cancelStockCount(id));
      // The person gave up this count, and what was typed in it with it.
      if (userId) keptCounts.drop(userId, id);
      setReviewing(false);
      setError(null);
    } catch (failure) {
      onClosed(failure);
    }
    setCancelling(false);
    setAsking(false);
  }

  const left = view ? view.total - view.counted : 0;
  const row = (label: string, value: string) => (
    <div className="flex flex-wrap gap-x-2">
      <dt className="font-semibold text-ink-muted">{label}</dt>
      <dd className="text-ink"><bdi>{value}</bdi></dd>
    </div>
  );
  const when = (at: string, name: string) => t('by', { day: dayInZone(at, timeZone), name: `⁨${name}⁩` });

  return (
    <AppShell>
      <Page width="reading" busy={!view && !error}>
        <Link to="/stock-counts" className={BACK_LINK}>{t('back')}</Link>
        <PageHeader
          title={t(reviewing ? 'review.title' : 'title')}
          subtitle={view && <bdi>{view.project.name}</bdi>}
          actions={view && <CountStatusBadge status={view.status} />}
        />
        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            {!view && <RetryButton onRetry={load} />}
          </div>
        )}
        {!view && refused && <OutOfReach countIds={[id]} />}
        {notice && <p role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">{notice}</p>}
        {!view && !error && <LoadingStatus shape="record" />}
        {view && (
          <>
            {!reviewing && (
              <Card>
                <div className="space-y-4">
                  <dl className="space-y-1 text-sm">
                    {row(t('started'), when(view.createdAt, view.startedBy.name))}
                    {view.closedAt && view.closedBy && row(t('closed'), when(view.closedAt, view.closedBy.name))}
                    {view.note && row(t('note'), view.note)}
                  </dl>
                  <p role="status" className="text-md font-semibold text-ink">
                    {t('progress', { counted: formatInt(view.counted, locale), total: formatInt(view.total, locale) })}
                  </p>
                  {view.status === StockCountStatus.OPEN && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" writes disabled={download.busy} onClick={() => void download.run(() => api.downloadStockCountSheet(view.id, 'pdf'))}>{t('sheetPdf')}</Button>
                        <Button variant="secondary" writes disabled={download.busy} onClick={() => void download.run(() => api.downloadStockCountSheet(view.id, 'xlsx'))}>{t('sheetXlsx')}</Button>
                      </div>
                      <ReadOnlyReason kind="download" />
                      {download.error && <Alert>{download.error}</Alert>}
                    </div>
                  )}
                </div>
              </Card>
            )}
            {view.canCancel && !view.canPost && <Alert tone="info">{t('archived')}</Alert>}

            {view.status === StockCountStatus.POSTED && (
              <Card title={t('table.difference')}>
                {left > 0 && <p className="mb-3 text-sm text-ink-muted">{t('left', { count: left, n: formatInt(left, locale) })}</p>}
                <DifferencesTable label={t('table.difference')} projectId={view.project.id} rows={resultRows(view.lines)} />
              </Card>
            )}
            <LeftCounts view={view} />
            {view.status !== StockCountStatus.POSTED && !reviewing && (
              <CountSheet view={view} paper={paper} onPaper={setPaper} onLines={onLines} onClosed={onClosed} onReview={view.canPost ? () => setReviewing(true) : undefined} />
            )}
            {reviewing && (
              <CountReview
                view={view}
                onLines={onLines}
                // Read again first: others may have counted meanwhile, and lines that arrived under a typed count would undo
                // it on screen, or let it go over theirs unasked.
                onBack={async () => { await load(); setReviewing(false); }}
                onPosted={(next) => { setView(next); setReviewing(false); setError(null); setNotice(t('post.done')); }}
                onClosed={onClosed}
              />
            )}
            {view.canCancel && !reviewing && (
              <Button variant="secondary" writes className="!text-danger-700" onClick={() => setAsking(true)}>{t('cancel.open')}</Button>
            )}
          </>
        )}
        {asking && (
          <ConfirmDialog
            title={t('cancel.title')}
            body={t('cancel.body')}
            confirm={t('cancel.open')}
            dismiss={t('cancel.keep')}
            confirmVariant="danger"
            busy={cancelling}
            onCancel={() => setAsking(false)}
            onConfirm={() => void cancel()}
          />
        )}
      </Page>
    </AppShell>
  );
}

/** What posting wrote, as signed differences: the sign is the adjustment's direction. */
function resultRows(lines: readonly StockCountLine[]) {
  return lines.flatMap(({ id, item, countedQty, adjustment }) => {
    if (countedQty === null) return [];
    const sign = adjustment?.direction === MovementDirection.OUT ? '-' : '';
    return [{
      id,
      item,
      countedQty,
      difference: adjustment ? `${sign}${adjustment.qty}` : '0',
      value: adjustment ? adjustment.value && `${sign}${adjustment.value}` : '0',
      voided: adjustment?.voided,
    }];
  });
}
