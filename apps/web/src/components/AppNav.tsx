import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, Role } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';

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
  { to: '/settings/users', labelKey: 'nav.users', roles: COMPANY_WIDE_ROLES },
  { to: '/settings/projects', labelKey: 'nav.projects', roles: COMPANY_WIDE_ROLES },
];

export function AppNav() {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  const role = session?.user.role;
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
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
