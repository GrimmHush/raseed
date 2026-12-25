import { Role } from '@raseed/shared';

export interface TourStep {
  /** `common:tour.<key>.title` and `.body`. */
  key: string;
  /** What it points at, best first: the first that is on screen. None: the words stand in the middle. */
  targets: readonly string[];
}

/** The menu button of a phone: where a link is that the bottom bar does not have. */
const MENU = '.app-topbar button[aria-expanded]:not([data-testid])';
const link = (to: string): string[] => [`aside a[href="${to}"]`, `.bottom-nav a[href="${to}"]`, MENU];

const WELCOME: TourStep = { key: 'welcome', targets: [] };
const ACCOUNT: TourStep = { key: 'account', targets: ['[data-testid="account-menu"]'] };
const ALERTS: TourStep = { key: 'alerts', targets: link('/alerts') };
const REPORTS: TourStep = { key: 'reports', targets: link('/reports') };

/** Short, and only what this role does on most days. */
const STEPS: Record<string, readonly TourStep[]> = {
  [Role.MANAGEMENT]: [
    WELCOME,
    { key: 'figures', targets: ['[data-tour="figures"]'] },
    REPORTS,
    { key: 'team', targets: link('/settings/users') },
    ACCOUNT,
  ],
  [Role.STORES_MANAGER]: [
    WELCOME,
    { key: 'record', targets: link('/movements/new') },
    { key: 'catalog', targets: link('/items') },
    { key: 'requests', targets: link('/edit-requests') },
    ALERTS,
    ACCOUNT,
  ],
  [Role.STOREKEEPER]: [
    WELCOME,
    { key: 'entry', targets: ['[data-tour="movement-type"]'] },
    { key: 'offline', targets: ['[data-tour="sync"]'] },
    { key: 'stock', targets: link('/items') },
    ALERTS,
    ACCOUNT,
  ],
  [Role.ACCOUNTANT]: [WELCOME, REPORTS, { key: 'prices', targets: link('/alerts') }, { key: 'stock', targets: link('/items') }, ACCOUNT],
};

export function stepsFor(role: string): readonly TourStep[] {
  return STEPS[role] ?? [WELCOME, ACCOUNT];
}

/** The element a step points at now, or null. A link the layout hides (the sidebar on a phone) is passed over. */
export function targetOnScreen(targets: readonly string[]): HTMLElement | null {
  for (const selector of targets) {
    const shown = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0);
    if (shown) return shown;
  }
  return null;
}
