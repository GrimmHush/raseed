import { useTranslation } from 'react-i18next';

/** What a list shows, and says politely, while its first fetch is in flight. */
export function LoadingStatus() {
  const { t } = useTranslation('common');
  return <p role="status" className="text-sm text-ink-muted">{t('loading')}</p>;
}
