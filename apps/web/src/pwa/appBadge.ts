type BadgingNavigator = Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

/** The number on the installed app's icon (D-223); 0 takes it away. A device that cannot draw one, or refuses, shows none. */
export function showAppBadge(count: number): void {
  const nav = navigator as BadgingNavigator;
  const done = count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.();
  done?.catch(() => undefined);
}
