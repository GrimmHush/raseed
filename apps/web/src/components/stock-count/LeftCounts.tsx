import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type LocaleValue, type StockCountView } from '@raseed/shared';
import { useAuth } from '../../auth/AuthProvider';
import { useCanWrite } from '../../auth/useSubscription';
import { keptCounts } from '../../offline/keptCounts';
import { displayName } from '../itemName';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';

/**
 * Counts that are only on this device and cannot be saved now (D-246): the stock count was closed before they were sent, or
 * the company is read-only. They are named, so that the person can still do something about them.
 */
export function LeftCounts({ view }: { view: StockCountView }) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const userId = useAuth().session?.user.id;
  const canWrite = useCanWrite();
  const [, setRemoved] = useState(false);
  if (!userId || (view.canCount && canWrite)) return null;
  const left = keptCounts.of(userId, view.id);
  const lines = view.lines.filter((line) => left[line.id]);
  if (lines.length === 0) return null;
  return (
    <Alert tone="warning">
      <p>{t(view.canCount ? 'leftover.waiting' : 'leftover.closed')}</p>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        {lines.map(({ id, item }) => (
          <li key={id}><bdi>{item.code}</bdi> <bdi>{displayName(item, locale)}</bdi>: <bdi>{left[id]!.text.trim() === '' ? t('sheet.notCounted') : `${left[id]!.text} ${item.unit}`}</bdi></li>
        ))}
      </ul>
      {!view.canCount && (
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => { keptCounts.drop(userId, view.id); setRemoved(true); }}>{t('leftover.remove')}</Button>
      )}
    </Alert>
  );
}
