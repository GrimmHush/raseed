import { useTranslation } from 'react-i18next';
import { TableSkeleton } from './TableSkeleton';

/**
 * What a list shows while its first fetch is in flight: a table skeleton, with one polite status that says
 * "Loading" to a screen reader. The skeleton itself is hidden from assistive technology.
 */
export function LoadingStatus({ rows }: { rows?: number }) {
  const { t } = useTranslation('common');
  return (
    <div role="status">
      <span className="sr-only">{t('loading')}</span>
      <TableSkeleton rows={rows} />
    </div>
  );
}
