import { useTranslation } from 'react-i18next';
import { TableSkeleton } from './TableSkeleton';

/** What is about to come: a list, a form, one record (its title, its facts, its lines), or an article. */
export type LoadingShape = 'list' | 'form' | 'record' | 'article';

const BAR = 'rounded-full bg-slate-200';

/**
 * What a screen shows while its first fetch is in flight: the shape of what is coming, so nothing jumps when it does,
 * with one polite status that says "Loading" to a screen reader. The shape itself is hidden from assistive technology.
 *
 * It waits a moment before it is seen (`animate-appear`): on a good connection the answer is there first, and a flash
 * of grey between two screens reads as a fault. It keeps its place meanwhile.
 */
export function LoadingStatus({ rows, shape = 'list' }: { rows?: number; shape?: LoadingShape }) {
  const { t } = useTranslation('common');
  return (
    <div role="status" className="animate-appear">
      <span className="sr-only">{t('loading')}</span>
      {shape === 'list' && <TableSkeleton rows={rows} />}
      {shape === 'form' && <FormSkeleton rows={rows} />}
      {shape === 'record' && (
        <div className="space-y-6">
          <div data-testid="record-skeleton" aria-hidden="true" className="space-y-6 motion-safe:animate-pulse">
            <div className={`h-8 w-48 ${BAR}`} />
            <div className="grid grid-cols-2 gap-x-4 gap-y-5 rounded-card bg-card p-5 shadow-card sm:grid-cols-3 sm:p-7">
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="space-y-2">
                  <div className={`h-2.5 w-16 ${BAR}`} />
                  <div className={`h-3.5 w-24 ${BAR}`} />
                </div>
              ))}
            </div>
          </div>
          <TableSkeleton rows={rows ?? 3} />
        </div>
      )}
      {shape === 'article' && (
        <div data-testid="article-skeleton" aria-hidden="true" className="space-y-8 pt-4 motion-safe:animate-pulse">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="space-y-3">
              <div className={`h-5 w-2/5 ${BAR}`} />
              {['w-full', 'w-11/12', 'w-full', 'w-3/5'].map((width, j) => <div key={j} className={`h-3 ${width} ${BAR}`} />)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** `rows` labelled fields and the button under them. */
function FormSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div data-testid="form-skeleton" aria-hidden="true" className="space-y-5 rounded-card bg-card p-5 shadow-card motion-safe:animate-pulse sm:p-7">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} data-skeleton-row className="space-y-2">
          <div className={`h-3 w-28 ${BAR}`} />
          <div className="h-12 rounded-control border border-slate-200 bg-slate-100" />
        </div>
      ))}
      <div className={`h-11 w-32 ${BAR}`} />
    </div>
  );
}
