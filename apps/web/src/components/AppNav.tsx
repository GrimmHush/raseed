import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import {
  ArrowLeftRight, Bell, Boxes, Building2, ClipboardList, FileBarChart, FileClock, FolderKanban, LayoutDashboard,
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
  /** `settings` entries sit under their own heading in the sidebar and drawer. */
  group: 'main' | 'settings';
  icon: LucideIcon;
}

// Mirrors who the API lets in (HANDOVER section 4). Hiding a link is a courtesy:
// the API refusal is the guarantee, and the routes behind these links do not
// rely on this list.
export const NAV_ENTRIES: readonly NavEntry[] = [
  // D-100: a storekeeper's and an accountant's `/` is their own screen (HomeGate), so the dashboard is not offered.
  { to: '/', labelKey: 'nav.dashboard', roles: COMPANY_WIDE_ROLES, group: 'main', icon: LayoutDashboard },
  { to: '/items', labelKey: 'nav.items', group: 'main', icon: Package },
  { to: '/movements/new', labelKey: 'nav.movements', roles: [Role.STOREKEEPER, Role.STORES_MANAGER], group: 'main', icon: ArrowLeftRight },
  { to: '/transfers', labelKey: 'nav.transfers', group: 'main', icon: Truck },
  { to: '/plan', labelKey: 'nav.plan', group: 'main', icon: ClipboardList },
  { to: '/assets', labelKey: 'nav.assets', group: 'main', icon: Boxes },
  { to: '/alerts', labelKey: 'nav.alerts', group: 'main', icon: Bell },
  // Every role may run at least one report (D-031); the picker lists only theirs.
  { to: '/reports', labelKey: 'nav.reports', group: 'main', icon: FileBarChart },
  { to: '/edit-requests', labelKey: 'nav.editRequests', roles: [Role.STOREKEEPER, Role.STORES_MANAGER], group: 'main', icon: PencilLine },
  // Import is never a way round the catalog rule (D-029, D-039): the stores manager's alone.
  { to: '/imports', labelKey: 'nav.imports', roles: [Role.STORES_MANAGER], group: 'main', icon: Upload },
  { to: '/settings/users', labelKey: 'nav.users', roles: COMPANY_WIDE_ROLES, group: 'settings', icon: Users },
  { to: '/settings/projects', labelKey: 'nav.projects', roles: COMPANY_WIDE_ROLES, group: 'settings', icon: FolderKanban },
  { to: '/settings/company', labelKey: 'nav.company', roles: [Role.MANAGEMENT], group: 'settings', icon: Building2 },
  { to: '/settings/custom-fields', labelKey: 'nav.customFields', roles: [Role.MANAGEMENT], group: 'settings', icon: Settings2 },
  { to: '/settings/billing', labelKey: 'nav.billing', roles: [Role.MANAGEMENT], group: 'settings', icon: Receipt },
  { to: '/settings/audit', labelKey: 'nav.audit', roles: [Role.MANAGEMENT], group: 'settings', icon: FileClock },
];

/**
 * The open-alert count on an Alerts link (the sidebar's, the drawer's and the bottom bar's): the number for the eye, and
 * the words, urgent part included, for the link's accessible name. Renders nothing when none are open.
 */
export function AlertsCountBadge({ counts, testId }: { counts: AlertCounts; testId: string }) {
  const { t, i18n } = useTranslation('common');
  const locale = i18n.language as LocaleValue;
  const open = totalOf(counts);
  if (open <= 0) return null;
  return (
    <span data-testid={testId} data-urgent={counts.urgent > 0 ? 'true' : 'false'} className="ms-1.5">
      <span aria-hidden="true">
        <Badge tone={counts.urgent > 0 ? 'danger' : 'info'}>{formatInt(open, locale)}</Badge>
      </span>
      <span className="sr-only">
        {t('nav.alertsCount', { count: open, n: formatInt(open, locale) })}
        {/* Two phrases that each stand alone, joined only by punctuation: never one sentence from two plurals. */}
        {counts.urgent > 0 && `${t('nav.listSeparator')}${t('nav.alertsUrgent', { count: counts.urgent, n: formatInt(counts.urgent, locale) })}`}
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
  const openAlerts = alertCounts ? totalOf(alertCounts) : 0;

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

  const groups = [
    { key: 'main', heading: null, entries: visible.filter((e) => e.group === 'main') },
    { key: 'settings', heading: t('nav.settingsGroup'), entries: visible.filter((e) => e.group === 'settings') },
  ].filter((g) => g.entries.length > 0);

  return (
    <nav aria-label={t('nav.label')}>
      <ul className="space-y-4">
        {groups.map((group) => (
          <li key={group.key}>
            {group.heading && (
              <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-white/90 rtl:normal-case rtl:tracking-normal">{group.heading}</p>
            )}
            <ul className="space-y-0.5">
              {group.entries.map((entry) => (
                <li key={entry.to}>
                  <NavLink
                    to={entry.to}
                    end={entry.to === '/'}
                    onClick={onNavigate}
                    // Darker tints, not lighter ones, on the brand gradient (M11 Task 6, checklist 02): white text on a
                    // white/20 tint over the gradient's teal stop is 3.73:1, on black/20 it is 7.62:1 (hover 6.44:1).
                    className={({ isActive }) =>
                      `flex min-h-11 items-center gap-3 rounded-control px-3 text-md text-white hover:bg-black/10 ${
                        isActive ? 'bg-black/20 font-semibold' : ''
                      }`}
                  >
                    <entry.icon aria-hidden className="h-5 w-5 shrink-0" />
                    <span className="min-w-0 flex-1">{t(entry.labelKey)}</span>
                    {entry.to === '/alerts' && alertCounts && openAlerts > 0 && (
                      <AlertsCountBadge counts={alertCounts} testId="alerts-count" />
                    )}
                    {entry.to === '/edit-requests' && isManager && pending > 0 && (
                      <span
                        data-testid="pending-badge"
                        aria-label={t('nav.pendingCount', { count: pending, n: formatInt(pending, locale) })}
                        className="ms-1.5 rounded-full bg-white px-1.5 text-xs font-bold text-brand-700 tabular-nums"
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
