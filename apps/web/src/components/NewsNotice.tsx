import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { isNewsSeen, markNewsSeen } from '../news/latestNews';
import { isTourSeen } from '../tour/tourStore';
import { Notice } from './ui/Notice';

/** Says once that something is new (D-230). Not to someone who has yet to be shown around: to them everything is new. */
export function NewsNotice() {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  const [closed, setClosed] = useState(false);
  const userId = session?.user.id;
  if (closed || !userId || !isTourSeen(userId) || isNewsSeen(userId)) return null;

  function close() {
    markNewsSeen(userId!);
    setClosed(true);
  }
  return (
    <Notice data-testid="news-notice">
      <span>{t('news.message')}</span>
      <span className="flex flex-wrap items-center gap-2">
        <Link to="/help/whats-new" onClick={close} className="flex min-h-11 items-center px-3 font-semibold text-brand-700 underline">{t('news.view')}</Link>
        <button type="button" onClick={close} className="min-h-11 px-3 text-ink-muted">{t('news.dismiss')}</button>
      </span>
    </Notice>
  );
}
