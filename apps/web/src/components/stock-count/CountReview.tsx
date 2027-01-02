import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dayInZone, dec, ERROR_CODES, formatInt, formatQtyUnit, timeInZone, type LocaleValue, type StockCountLine, type StockCountReview, type StockCountView } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { useAuth, useCompanyTimeZone } from '../../auth/AuthProvider';
import { useErrorText } from '../../auth/formErrors';
import { ConfirmDialog } from '../ConfirmDialog';
import { ReadOnlyReason } from '../ReadOnlyReason';
import { isStaleWrite } from '../StaleWriteAlert';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Money } from '../ui/Figures';
import { LoadingStatus } from '../ui/LoadingStatus';
import { RetryButton } from '../ui/RetryButton';
import { DifferencesTable, type DifferenceRow } from './DifferencesTable';
import { timed, toServer } from './serverClock';

/** The codes a refused posting names, each isolated: they are user text in a sentence of either direction. */
function shortCodes(error: unknown): string | null {
  const items = error instanceof ApiError && error.code === ERROR_CODES.INSUFFICIENT_STOCK ? error.details?.items : undefined;
  return Array.isArray(items) && items.length > 0 ? (items as { itemCode: string }[]).map((i) => `⁨${i.itemCode}⁩`).join(' · ') : null;
}

/** The count beside the books, and the posting. What is posted is exactly what is on screen: the server compares the key. */
export function CountReview({ view, onLines, onBack, onPosted, onClosed }: {
  view: StockCountView;
  onLines: (lines: StockCountLine[]) => void;
  /** Back to the sheet, once it is read again. */
  onBack: () => Promise<void>;
  onPosted: (next: StockCountView) => void;
  /** The count was closed, or its project archived, meanwhile. */
  onClosed: (error: unknown) => void;
}) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const userId = useAuth().session?.user.id;
  const zone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const [review, setReview] = useState<StockCountReview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [posting, setPosting] = useState(false);
  /** The line being counted again at the same number. */
  const [recounting, setRecounting] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const refused = useCallback((error: unknown): boolean => {
    const code = error instanceof ApiError ? error.code : null;
    if (code !== ERROR_CODES.STOCK_COUNT_CLOSED && code !== ERROR_CODES.PROJECT_ARCHIVED) return false;
    onClosed(error);
    return true;
  }, [onClosed]);

  const load = useCallback(async () => {
    try {
      setReview(await api.stockCountReview(view.id));
      setLoadFailed(false);
    } catch (error) {
      if (refused(error)) return;
      setLoadFailed(true);
      setFailure(forError(error));
    }
  }, [api, forError, refused, view.id]);
  useEffect(() => { void load(); }, [load]);

  async function post() {
    if (!review) return;
    setPosting(true);
    setFailure(null);
    try {
      onPosted(await api.postStockCount(view.id, { reviewKey: review.key }));
      return;
    } catch (error) {
      if (refused(error)) return;
      if (error instanceof ApiError && error.code === ERROR_CODES.STOCK_COUNT_CHANGED) {
        // The figures first, then the words that say they are new.
        await load();
        setFailure(`${forError(error)} ${t('review.changed')}`);
      } else {
        const codes = shortCodes(error);
        setFailure(codes === null ? forError(error) : t('post.short', { codes }));
      }
    }
    setPosting(false);
    setAsking(false);
  }

  /** The same number, counted now: the books are then compared with it as of this moment. */
  async function countAgain({ id, countedQty }: DifferenceRow) {
    // The line as the review shows it, which others may have counted since the sheet was read.
    const version = review?.lines.find((line) => line.lineId === id)?.version ?? 0;
    setRecounting(id);
    setFailure(null);
    try {
      const saved = await timed(() => api.saveStockCountLines(view.id, {
        sentAt: new Date(toServer(Date.now())).toISOString(), lines: [{ lineId: id, version, countedQty, countedAgoMs: 0 }],
      }));
      onLines(saved.lines);
      await load();
    } catch (error) {
      if (refused(error)) return;
      if (isStaleWrite(error)) {
        // Someone else counted it meanwhile: theirs is shown, and nothing was saved over it.
        const details = (error as ApiError).details?.current;
        const current = Array.isArray(details) ? (details as StockCountLine[]) : [];
        onLines(current);
        await load();
        // An earlier press that was saved though its answer was lost did what this one asks.
        const mine = current.some((line) => line.id === id && line.version === version + 1 && line.countedBy?.id === userId && line.countedQty !== null && dec(line.countedQty).equals(dec(countedQty)));
        if (!mine) setFailure(`${forError(error)} ${t('review.changed')}`);
      } else setFailure(forError(error));
    }
    setRecounting(null);
  }

  async function back() {
    setLeaving(true);
    await onBack();
  }

  const left = review !== null && review.uncounted > 0 ? t('left', { count: review.uncounted, n: formatInt(review.uncounted, locale) }) : null;
  return (
    <Card>
      <div className="space-y-4">
        {failure && <Alert>{failure}</Alert>}
        {loadFailed && <RetryButton onRetry={async () => { setFailure(null); await load(); }} />}
        {!review && !loadFailed && <LoadingStatus />}
        {review && (
          <>
            {left && <p className="text-sm text-ink-muted">{left}</p>}
            <DifferencesTable
              label={t('review.title')}
              projectId={view.project.id}
              rows={review.lines.map(({ lineId, countedAt, version: _version, ...row }) => ({
                id: lineId, ...row, countedAt: `⁦${dayInZone(countedAt, zone)} ${timeInZone(countedAt, zone)}⁩`,
              }))}
              recount={view.canCount ? (row) => {
                const text = t('review.same', { qty: formatQtyUnit(row.countedQty, row.item.unit, locale) });
                return (
                  <Button variant="secondary" size="sm" writes aria-label={`${text} (⁨${row.item.code}⁩)`} loading={recounting === row.id} disabled={recounting !== null} onClick={() => void countAgain(row)}>
                    {text}
                  </Button>
                );
              } : undefined}
            />
            <p className="text-md font-semibold text-ink">{t('review.worth')}: <Money value={review.value} /></p>
          </>
        )}
        <ReadOnlyReason />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={leaving} onClick={() => void back()}>{t('review.back')}</Button>
          <Button writes disabled={!review || loadFailed || leaving || recounting !== null} onClick={() => setAsking(true)}>{t('review.post')}</Button>
        </div>
      </div>
      {asking && review && (
        <ConfirmDialog
          title={t('post.title')}
          body={[t('post.body', { count: review.differences, n: formatInt(review.differences, locale) }), left].filter(Boolean).join(' ')}
          confirm={t('review.post')}
          busy={posting}
          onCancel={() => setAsking(false)}
          onConfirm={() => void post()}
        />
      )}
    </Card>
  );
}
