import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { Role, type RoleValue } from '@raseed/shared';
import { useKnownAlertCounts } from '../../auth/alertStore';
import { useAuth } from '../../auth/AuthProvider';
import { AlertsCountBadge, badgeCount, NAV_ENTRIES, type NavEntry } from '../AppNav';

/**
 * M23 (D-192 ruling 1): the four links each role reaches for most, in the bar at the foot of a phone's screen. Paths
 * only: the label and icon come from NAV_ENTRIES, so the bar and the drawer cannot drift apart.
 */
export const BOTTOM_NAV: Record<RoleValue, readonly string[]> = {
  [Role.STOREKEEPER]: ['/movements/new', '/transfers', '/items', '/alerts'],
  [Role.STORES_MANAGER]: ['/', '/movements/new', '/items', '/alerts'],
  [Role.MANAGEMENT]: ['/', '/reports', '/items', '/alerts'],
  [Role.ACCOUNTANT]: ['/reports', '/items', '/transfers', '/alerts'],
};

/**
 * A role's bottom links as nav entries, in the bar's order. A path with no entry is dropped (BottomNav.test pins that
 * none is).
 */
export function bottomEntries(role: string): NavEntry[] {
  const paths = (BOTTOM_NAV as Record<string, readonly string[] | undefined>)[role] ?? [];
  return paths
    .map((path) => NAV_ENTRIES.find((entry) => entry.to === path))
    .filter((entry): entry is NavEntry => entry !== undefined);
}

/**
 * The bottom bar below `lg` (the sidebar takes over from there). Fixed at the foot of the layout viewport; its height
 * is `--bottom-nav` in index.css, which the content column, the page's scroll padding and movement entry's submit bar
 * all clear. Nothing about it changes with focus (ruling 2): a bar that moved on a blur would move Submit under a tap.
 * While the drawer is open it leaves the accessibility tree and the tab order (`hidden`).
 */
export function BottomNav({ hidden }: { hidden: boolean }) {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  const alertCounts = useKnownAlertCounts(session);
  if (!session) return null;
  const entries = bottomEntries(session.user.role);
  if (entries.length === 0) return null;

  return (
    <nav
      aria-label={t('nav.bottomLabel')}
      className="bottom-nav fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-card lg:hidden"
      // React 18.3's types have no boolean `inert`; the attribute is what the browser reads (BottomNav.test pins it).
      {...(hidden ? { 'aria-hidden': true, ...({ inert: '' } as Record<string, string>) } : {})}
    >
      <ul className="flex">
        {entries.map((entry) => (
          <li key={entry.to} className="min-w-0 flex-1">
            <NavLink
              to={entry.to}
              end={entry.to === '/'}
              // The bar is 3.5rem tall (--bottom-nav): a 20px icon and two tight lines of text-xs fit in it, so a label
              // that wraps does not make the bar taller than the space kept for it. "Record" is short for the same reason.
              className={({ isActive }) =>
                `relative flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-0.5 text-center text-xs leading-tight transition duration-150 active:scale-95 ${
                  isActive ? 'font-semibold text-brand-700' : 'text-ink-muted'
                }`}
            >
              <entry.icon aria-hidden className="h-5 w-5 shrink-0" />
              <span className="max-w-full break-words">{t(entry.to === '/movements/new' ? 'nav.record' : entry.labelKey)}</span>
              {/* After the label, so the link's name reads "Alerts, 4 open alerts" as the sidebar's does; drawn at the
                  icon's top end corner. */}
              {entry.to === '/alerts' && alertCounts && badgeCount(alertCounts) > 0 && (
                <span className="absolute top-0.5 start-1/2">
                  <AlertsCountBadge counts={alertCounts} testId="bottom-nav-alerts-count" />
                </span>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
