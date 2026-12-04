import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, formatInt, Role, type LocaleValue } from '@raseed/shared';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { EDIT_REQUESTS_CHANGED } from '../routes/EditRequests';

export interface NavEntry {
  to: string;
  labelKey: string;
  /** Absent means every signed-in role. */
  roles?: readonly string[];
}

// Mirrors who the API lets in (HANDOVER section 4). Hiding a link is a courtesy:
// the API refusal is the guarantee, and the routes behind these links do not
// rely on this list.
export const NAV_ENTRIES: readonly NavEntry[] = [
  { to: '/', labelKey: 'nav.dashboard' },
  { to: '/items', labelKey: 'nav.items' },
  { to: '/movements/new', labelKey: 'nav.movements', roles: [Role.STOREKEEPER, Role.STORES_MANAGER] },
  { to: '/transfers', labelKey: 'nav.transfers' },
  { to: '/plan', labelKey: 'nav.plan' },
  { to: '/assets', labelKey: 'nav.assets' },
  { to: '/alerts', labelKey: 'nav.alerts' },
  // Every role may run at least one report (D-031); the picker lists only theirs.
  { to: '/reports', labelKey: 'nav.reports' },
  { to: '/edit-requests', labelKey: 'nav.editRequests', roles: [Role.STOREKEEPER, Role.STORES_MANAGER] },
  // Import is never a way round the catalog rule (D-029, D-039): the stores manager's alone.
  { to: '/imports', labelKey: 'nav.imports', roles: [Role.STORES_MANAGER] },
  { to: '/settings/users', labelKey: 'nav.users', roles: COMPANY_WIDE_ROLES },
  { to: '/settings/projects', labelKey: 'nav.projects', roles: COMPANY_WIDE_ROLES },
  { to: '/settings/company', labelKey: 'nav.company', roles: [Role.MANAGEMENT] },
  { to: '/settings/custom-fields', labelKey: 'nav.customFields', roles: [Role.MANAGEMENT] },
  { to: '/settings/billing', labelKey: 'nav.billing', roles: [Role.MANAGEMENT] },
  { to: '/settings/audit', labelKey: 'nav.audit', roles: [Role.MANAGEMENT] },
];

export function AppNav() {
  const { t, i18n } = useTranslation('common');
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const role = session?.user.role;
  const api = useApi();
  const [pending, setPending] = useState(0);
  const isManager = role === Role.STORES_MANAGER;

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

  return (
    <nav aria-label={t('nav.label')} className="mx-auto w-full max-w-5xl overflow-x-auto px-4">
      <ul className="flex gap-1">
        {visible.map((entry) => (
          <li key={entry.to}>
            <NavLink
              to={entry.to}
              end={entry.to === '/'}
              className={({ isActive }) =>
                `flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-semibold ${
                  isActive ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
            >
              {t(entry.labelKey)}
              {entry.to === '/edit-requests' && isManager && pending > 0 && (
                <span
                  data-testid="pending-badge"
                  aria-label={t('nav.pendingCount', { n: formatInt(pending, locale) })}
                  className="ms-1.5 rounded-full bg-brand-700 px-1.5 text-xs font-bold text-white tabular-nums"
                >
                  {formatInt(pending, locale)}
                </span>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
