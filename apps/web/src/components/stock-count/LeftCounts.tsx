import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatInt, StockCountStatus, type LocaleValue, type StockCountView } from '@raseed/shared';
import { useAuth } from '../../auth/AuthProvider';
import { useCanWrite } from '../../auth/useSubscription';
import { keptCounts, sameCount } from '../../offline/keptCounts';
import { displayName } from '../itemName';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { isAsSent } from './useCountDrafts';

/**
 * Counts that are only on this device and cannot be saved now (D-246): the stock count was closed before they were sent, the
 * person may not count in it any more, or the company is read-only. They are named, so that the person can still do something about them. One that did arrive, though its
 * answer was lost, is not among them: it is let go of.
 */
export function LeftCounts({ view }: { view: StockCountView }) {
  const { t, i18n } = useTranslation('counts');
  const locale = i18n.language as LocaleValue;
  const userId = useAuth().session?.user.id;
  const canWrite = useCanWrite();
  const [, setRemoved] = useState(false);
  const shown = userId !== undefined && !(view.canCount && canWrite);
  const { drafts: left, sent } = shown ? keptCounts.of(userId, view.id) : { drafts: {}, sent: [] };
  const arrived = view.lines.filter((line) => left[line.id] && sent.some((e) => isAsSent(e, line, userId) && sameCount(e.typed, left[line.id]!))).map((line) => line.id);
  const settled = arrived.join();
  useEffect(() => { if (userId && !view.canCount && settled !== '') keptCounts.forget(userId, view.id, settled.split(',')); }, [userId, view.id, view.canCount, settled]);
  if (!shown) return null;
  const lines = view.lines.filter((line) => left[line.id] && !arrived.includes(line.id));
  if (lines.length === 0) return null;
  return (
    <Alert tone="warning">
      <p>{t(view.canCount ? 'leftover.waiting' : view.status === StockCountStatus.OPEN ? 'leftover.notYours' : 'leftover.closed')}</p>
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

/** The same for stock counts that the person cannot open any more, as after a move to another project: their items are not known here. */
export function OutOfReach({ countIds }: { countIds: readonly string[] }) {
  const { t, i18n } = useTranslation('counts');
  const userId = useAuth().session?.user.id;
  const [, setRemoved] = useState(false);
  const n = userId ? countIds.reduce((sum, id) => sum + Object.keys(keptCounts.of(userId, id).drafts).length, 0) : 0;
  if (!userId || n === 0) return null;
  return (
    <Alert tone="warning">
      <p>{t('leftover.outOfReach', { n: formatInt(n, i18n.language as LocaleValue) })}</p>
      <Button variant="secondary" size="sm" className="mt-3" onClick={() => { countIds.forEach((id) => keptCounts.drop(userId, id)); setRemoved(true); }}>{t('leftover.remove')}</Button>
    </Alert>
  );
}
