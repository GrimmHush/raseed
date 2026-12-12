import { useEffect } from 'react';

/**
 * The tab title of a screen: "<title> | Raseed", or "Raseed" when the screen has no plain-text title. PageHeader and
 * AuthScreen call it, so every screen with an h1 names its tab (WCAG 2.4.2) and no screen keeps the previous one's.
 */
export function usePageTitle(title: string | undefined): void {
  useEffect(() => {
    document.title = title ? `${title} | Raseed` : 'Raseed';
  }, [title]);
}
