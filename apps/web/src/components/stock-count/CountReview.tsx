import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES, formatInt, type LocaleValue, type StockCountReview, type StockCountView } from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';
import { ConfirmDialog } from '../ConfirmDialog';
import { ReadOnlyReason } from '../ReadOnlyReason';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Money } from '../ui/Figures';
import { LoadingStatus } from '../ui/LoadingStatus';
import { RetryButton } from '../ui/RetryButton';
import { DifferencesTable } from './DifferencesTable';

/** The codes a refused posting names, each isolated: they are user text in a sentence of either direction. */
function shortCodes(error: unknown): string | null {
  const items = error instanceof ApiError && error.code === ERROR_CODES.INSUFFICIENT_STOCK ? error.details?.items : undefined;
  return Array.isArray(items) && items.length > 0 ? (items as { itemCode: string }[]).map((i) => `⁨${i.itemCode}⁩`).join(' · ') : null;
}

/** The count beside the books, and the posting. What is posted is exactly what is on screen: the server compares the key. */
export function CountReview({ view, onBack, onPosted, onClosed }: {
  view: StockCountView;
  onBack: () => void;
  onPosted: (next: StockCountView) => void;
  /** The count was closed, or its project archived, meanwhile. */
  onClosed: (error: unknown) => void;
}) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { forError } = useErrorText();
  const [review, setReview] = useState<StockCountReview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [posting, setPosting] = useState(false);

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
              rows={review.lines.map(({ lineId, ...row }) => ({ id: lineId, ...row }))}
            />
            <p className="text-md font-semibold text-ink">{t('review.worth')}: <Money value={review.value} /></p>
          </>
        )}
        <ReadOnlyReason />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onBack}>{t('review.back')}</Button>
          <Button writes disabled={!review || loadFailed} onClick={() => setAsking(true)}>{t('review.post')}</Button>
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
