import { Role } from '@raseed/shared';

/**
 * D-100: the screen each role works in. A storekeeper records movements; an accountant reads reports. Management and
 * the stores manager keep the dashboard. `/movements/new` opens offline; `/reports` then says it needs a connection.
 */
const ROLE_HOME: Partial<Record<string, string>> = {
  [Role.STOREKEEPER]: '/movements/new',
  [Role.ACCOUNTANT]: '/reports',
};

/** Where `/` takes this role: its own screen, or the dashboard at `/` itself. */
export function roleHome(role: string): string {
  return ROLE_HOME[role] ?? '/';
}
