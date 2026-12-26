import { Role } from '@raseed/shared';

export interface TourStep {
  /** `common:tour.<key>.title` and `.body`. */
  key: string;
  /** The screen it opens. None: it stays where it is. */
  path?: string;
  /** What it points at, best first: the first that is on screen. None: the words stand in the middle. */
  targets: readonly string[];
}

/** The top of a screen: its name, and the button that adds something. There as soon as the screen is. */
const HEADER = 'main header';
const mark = (name: string) => `[data-tour="${name}"]`;
const at = (key: string, path: string, ...targets: string[]): TourStep => ({ key, path, targets: [...targets, HEADER] });

const WELCOME: TourStep = { key: 'welcome', targets: [] };
const ACCOUNT: TourStep = { key: 'account', targets: ['[data-testid="account-menu"]'] };
const ALERTS = at('alerts', '/alerts');
const REPORTS = at('reports', '/reports', mark('pick'));
const ASSETS = at('assets', '/assets');

/** Every screen this role works in, in the order a new company meets them. */
const STEPS: Record<string, readonly TourStep[]> = {
  [Role.MANAGEMENT]: [
    WELCOME,
    at('figures', '/', mark('figures')),
    at('projects', '/settings/projects', mark('add')),
    at('people', '/settings/users', mark('add')),
    at('items', '/items'),
    at('transfers', '/transfers'),
    at('plan', '/plan'),
    ASSETS,
    ALERTS,
    REPORTS,
    at('billing', '/settings/billing'),
    ACCOUNT,
    // The setup list, while there is one.
    { key: 'finishSetup', path: '/', targets: [mark('setup')] },
  ],
  [Role.STORES_MANAGER]: [
    WELCOME,
    at('figures', '/', mark('figures')),
    at('catalog', '/items'),
    at('import', '/imports', mark('add')),
    at('record', '/movements/new', mark('movement-type')),
    at('send', '/transfers'),
    at('planEdit', '/plan'),
    ASSETS,
    at('requests', '/edit-requests'),
    ALERTS,
    REPORTS,
    ACCOUNT,
    { key: 'finishSetup', path: '/', targets: [mark('setup')] },
  ],
  [Role.STOREKEEPER]: [
    WELCOME,
    at('entry', '/movements/new', mark('movement-type')),
    { key: 'offline', targets: [mark('sync')] },
    at('stock', '/items'),
    at('send', '/transfers'),
    at('mistake', '/edit-requests'),
    ALERTS,
    REPORTS,
    ACCOUNT,
    { key: 'finish', targets: [] },
  ],
  [Role.ACCOUNTANT]: [
    WELCOME,
    REPORTS,
    at('prices', '/alerts'),
    at('stock', '/items'),
    at('transfers', '/transfers'),
    at('plan', '/plan'),
    ASSETS,
    ACCOUNT,
    { key: 'finish', targets: [] },
  ],
};

export function stepsFor(role: string): readonly TourStep[] {
  return STEPS[role] ?? [WELCOME, ACCOUNT];
}

/** The element a step points at now, or null. One the layout hides, or a screen still loading, is passed over. */
export function targetOnScreen(targets: readonly string[]): HTMLElement | null {
  for (const selector of targets) {
    const shown = [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0);
    if (shown) return shown;
  }
  return null;
}

/** Where a screen's link is, for a walk without a connection: the sidebar, the bottom bar, or the phone's menu button. */
export function linkTo(path: string): string[] {
  return [`aside a[href="${path}"]`, `.bottom-nav a[href="${path}"]`, '.app-topbar button[aria-expanded]:not([data-testid])'];
}
