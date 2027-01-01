import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import {
  ArrowLeftRight, Bell, Boxes, Building2, ClipboardCheck, ClipboardList, FileBarChart, FileClock, FolderKanban, History, LayoutDashboard,
  Package, PencilLine, Receipt, Settings2, Truck, Upload, Users,
  type LucideIcon,
} from 'lucide-react';
import { COMPANY_WIDE_ROLES, formatInt, Role, type LocaleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { useKnownAlertCounts, type AlertCounts } from '../auth/alertStore';
import { useAuth } from '../auth/AuthProvider';
import { totalOf } from './alertSeverity';
import { Badge } from './ui/Badge';
import { EDIT_REQUESTS_CHANGED } from '../routes/editRequestsChanged';

export interface NavEntry {
  to: string;
  labelKey: string;
  /** Absent means every signed-in role. */
  roles?: readonly string[];
  /** M33: what the entry is for. Each group after the first has its heading in the sidebar and the drawer. */
  group: 'overview' | 'stock' | 'records' | 'settings';
  icon: LucideIcon;
}

// Mirrors who the API lets in (HANDOVER section 4). Hiding a link is a courtesy:
// the API refusal is the guarantee, and the routes behind these links do not
// rely on this list.
export const NAV_ENTRIES: readonly NavEntry[] = [
  // D-100: a storekeeper's and an accountant's `/` is their own screen (HomeGate), so the dashboard is not offered.
  { to: '/', labelKey: 'nav.dashboard', roles: COMPANY_WIDE_ROLES, group: 'overview', icon: LayoutDashboard },
  { to: '/alerts', labelKey: 'nav.alerts', group: 'overview', icon: Bell },
  { to: '/items', labelKey: 'nav.items', group: 'stock', icon: Package },
  { to: '/movements/new', labelKey: 'nav.movements', roles: [Role.STOREKEEPER, Role.STORES_MANAGER], group: 'stock', icon: ArrowLeftRight },
  { to: '/transfers', labelKey: 'nav.transfers', group: 'stock', icon: Truck },
  { to: '/stock-counts', labelKey: 'nav.counts', group: 'stock', icon: ClipboardCheck },
  { to: '/plan', labelKey: 'nav.plan', group: 'stock', icon: ClipboardList },
  { to: '/assets', labelKey: 'nav.assets', group: 'stock', icon: Boxes },
  // Every role (M38, D-241): the API limits a storekeeper and an accountant to their own project.
  { to: '/movements', labelKey: 'nav.allMovements', group: 'records', icon: History },
  // Every role may run at least one report (D-031); the picker lists only theirs.
  { to: '/reports', labelKey: 'nav.reports', group: 'records', icon: FileBarChart },
  { to: '/edit-requests', labelKey: 'nav.editRequests', roles: [Role.STOREKEEPER, Role.STORES_MANAGER], group: 'records', icon: PencilLine },
  // Import is never a way round the catalog rule (D-029, D-039): the stores manager's alone.
  { to: '/imports', labelKey: 'nav.imports', roles: [Role.STORES_MANAGER], group: 'records', icon: Upload },
  { to: '/settings/users', labelKey: 'nav.users', roles: COMPANY_WIDE_ROLES, group: 'settings', icon: Users },
  { to: '/settings/projects', labelKey: 'nav.projects', roles: COMPANY_WIDE_ROLES, group: 'settings', icon: FolderKanban },
  { to: '/settings/company', labelKey: 'nav.company', roles: [Role.MANAGEMENT], group: 'settings', icon: Building2 },
  { to: '/settings/custom-fields', labelKey: 'nav.customFields', roles: [Role.MANAGEMENT], group: 'settings', icon: Settings2 },
  { to: '/settings/billing', labelKey: 'nav.billing', roles: [Role.MANAGEMENT], group: 'settings', icon: Receipt },
  { to: '/settings/audit', labelKey: 'nav.audit', roles: [Role.MANAGEMENT], group: 'settings', icon: FileClock },
];

/** The groups in the order they show: what needs a look, the stock itself, what is written about it, the settings. */
const NAV_GROUPS = [
  { key: 'overview', heading: null },
  { key: 'stock', heading: 'nav.stockGroup' },
  { key: 'records', heading: 'nav.recordsGroup' },
  { key: 'settings', heading: 'nav.settingsGroup' },
] as const;

/**
 * The number beside Alerts (D-217): what is urgent, or, with nothing urgent, what is worth a check. Follow-ups (a price
 * still to enter) have their list on the alerts page and raise no number: 246 of them hid the two that mattered.
 */
export function badgeCount(counts: AlertCounts): number {
  return counts.urgent > 0 ? counts.urgent : counts.attention;
}

/**
 * `badgeCount` on an Alerts link (the sidebar's, the drawer's and the bottom bar's): the number for the eye, and the
 * words, how many are open in all included, for the link's accessible name. Renders nothing at zero.
 */
export function AlertsCountBadge({ counts, testId }: { counts: AlertCounts; testId: string }) {
  const { t, i18n } = useTranslation(['common', 'alerts']);
  const locale = i18n.language as LocaleValue;
  const shown = badgeCount(counts);
  if (shown === 0) return null;
  const open = totalOf(counts);
  return (
    <span data-testid={testId} data-urgent={counts.urgent > 0 ? 'true' : 'false'} className="ms-1.5">
      <span aria-hidden="true">
        <Badge tone={counts.urgent > 0 ? 'danger' : 'warning'}>{formatInt(shown, locale)}</Badge>
      </span>
      <span className="sr-only">
        {counts.urgent > 0
          ? t('common:nav.alertsUrgent', { count: shown, n: formatInt(shown, locale) })
          : t('alerts:banner_check', { count: shown, n: formatInt(shown, locale) })}
        {/* Two phrases that each stand alone, joined only by punctuation: never one sentence from two plurals. */}
        {open > shown && `${t('common:nav.listSeparator')}${t('common:nav.alertsCount', { count: open, n: formatInt(open, locale) })}`}
      </span>
    </span>
  );
}

/**
 * The grouped, role-filtered links, with the manager's pending edit-request badge and the open-alert count. Sidebar
 * and drawer both render it.
 */
export function AppNavLinks({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { t, i18n } = useTranslation('common');
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const role = session?.user.role;
  const api = useApi();
  const [pending, setPending] = useState(0);
  const isManager = role === Role.STORES_MANAGER;
  // The banner's own read fills these (one fetch per navigation); unknown or none open shows no count.
  const alertCounts = useKnownAlertCounts(session);

  // The count is the manager's to act on, so only the manager asks for it. A failed read leaves the
  // badge off: a nav that errors is worse than one that is a little behind.
  const refresh = useCallback(async () => {
    try {
      const result = await api.editRequestPendingCount();
      setPending(typeof result?.count === 'number' ? result.count : 0);
    } catch {
      setPending(0);
    }
  }, [api]);
  useEffect(() => {
    if (!isManager) return;
    void refresh();
    const onChanged = () => void refresh();
    window.addEventListener(EDIT_REQUESTS_CHANGED, onChanged);
    return () => window.removeEventListener(EDIT_REQUESTS_CHANGED, onChanged);
  }, [isManager, refresh]);

  const visible = NAV_ENTRIES.filter((entry) => !entry.roles || (role !== undefined && entry.roles.includes(role)));

  const groups = NAV_GROUPS
    .map(({ key, heading }) => ({ key, heading, entries: visible.filter((entry) => entry.group === key) }))
    .filter((group) => group.entries.length > 0);

  return (
    <nav aria-label={t('nav.label')}>
      <ul className="space-y-5">
        {groups.map((group) => (
          <li key={group.key}>
            {group.heading && (
              <p className="mb-1 px-3 text-xs font-semibold text-ink-subtle">{t(group.heading)}</p>
            )}
            <ul className="space-y-0.5">
              {group.entries.map((entry) => (
                <li key={entry.to}>
                  <NavLink
                    to={entry.to}
                    // Record movement is an entry of its own: on its screen the list's link is not the current one.
                    end={entry.to === '/' || entry.to === '/movements'}
                    onClick={onNavigate}
                    // 40px under a mouse, 44px on a touch screen (a tablet shows the sidebar too, and the drawer is all touch).
                    className={({ isActive }) =>
                      `group relative flex min-h-10 items-center gap-3 rounded-control px-3 text-md transition duration-150 coarse:min-h-11 active:scale-[0.98] ${
                        isActive ? 'font-semibold text-brand-800' : 'text-ink-muted hover:bg-slate-100 hover:text-ink'
                      }`}
                  >
                    {/* The current entry's highlight, an element of its own so that it can slide to the next one (index.css). A
                        tint, because its moving picture is drawn over the words; at rest it lies under them (each is `relative`). NavLink sets aria-current on the link. */}
                    <span aria-hidden="true" className="nav-pill absolute inset-0 hidden rounded-control bg-brand-700/10 dark:bg-brand-600/20 group-aria-[current=page]:block" />
                    <entry.icon aria-hidden className="relative h-5 w-5 shrink-0" />
                    <span className="relative min-w-0 flex-1">{t(entry.labelKey)}</span>
                    {entry.to === '/alerts' && alertCounts && (
                      <span className="relative flex"><AlertsCountBadge counts={alertCounts} testId="alerts-count" /></span>
                    )}
                    {entry.to === '/edit-requests' && isManager && pending > 0 && (
                      <span
                        data-testid="pending-badge"
                        aria-label={t('nav.pendingCount', { count: pending, n: formatInt(pending, locale) })}
                        className="relative ms-1.5 rounded-full bg-brand-100 px-2.5 py-0.5 text-xs font-semibold text-brand-800 tabular-nums"
                      >
                        {formatInt(pending, locale)}
                      </span>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  );
}
