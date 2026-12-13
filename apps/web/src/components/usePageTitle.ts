import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * The tab title of a screen: "<title> | <app name>", or the app name alone when the screen has no plain-text title.
 * The app name is localized (common:app.name, «رصيد» in Arabic; ruling R13). PageHeader and AuthScreen call it, so
 * every screen with an h1 names its tab (WCAG 2.4.2) and no screen keeps the previous one's.
 */
export function usePageTitle(title: string | undefined): void {
  const { t } = useTranslation('common');
  const appName = t('app.name');
  useEffect(() => {
    document.title = title ? `${title} | ${appName}` : appName;
  }, [title, appName]);
}
