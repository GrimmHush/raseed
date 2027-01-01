import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { ItemSummaryResponse, LocaleValue } from '@raseed/shared';
import { displayName } from './itemName';
import { Alert } from './ui/Alert';

/** M37 (D-235): the items that already have the name being given. It warns; the save can still go on. */
export function SameNameWarning({ items }: { items: readonly ItemSummaryResponse[] }) {
  const { t, i18n } = useTranslation('catalog');
  return (
    <Alert tone="warning">
      <p className="font-semibold">{t('form.sameName.title')}</p>
      <ul className="my-1 space-y-1">
        {items.map((item) => (
          <li key={item.id}>
            <Link to={`/items/${item.id}/card`} className="inline-flex min-h-6 items-center font-semibold underline coarse:min-h-11">
              <span><bdi>{item.code}</bdi> <bdi>{displayName(item, i18n.language as LocaleValue)}</bdi></span>
            </Link>
            {!item.active && <span> ({t('inactive')})</span>}
          </li>
        ))}
      </ul>
      <p>{t('form.sameName.help')}</p>
    </Alert>
  );
}
