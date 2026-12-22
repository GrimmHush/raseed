export interface MaintenanceNotice {
  startsAt: string;
  endsAt: string;
}

/**
 * M26: the planned-maintenance window `GET /me` reports. Both instants come from the environment (`env.ts` has
 * checked they are offset ISO 8601 and that the end follows the start); null when unset or once the window is over.
 */
export function maintenanceNotice(env: { MAINTENANCE_STARTS_AT?: string; MAINTENANCE_ENDS_AT?: string }, now: Date): MaintenanceNotice | null {
  if (!env.MAINTENANCE_STARTS_AT || !env.MAINTENANCE_ENDS_AT) return null;
  const startsAt = new Date(env.MAINTENANCE_STARTS_AT);
  const endsAt = new Date(env.MAINTENANCE_ENDS_AT);
  if (now.getTime() >= endsAt.getTime()) return null;
  return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
}

/**
 * M27 (D-198, plan ruling 5): the window an email is due for at `now`: the announced window while it has not started,
 * else null (once it has started, the banner alone says so). Same input as `maintenanceNotice`.
 */
export function maintenanceEmailDue(env: { MAINTENANCE_STARTS_AT?: string; MAINTENANCE_ENDS_AT?: string }, now: Date): MaintenanceNotice | null {
  const notice = maintenanceNotice(env, now);
  if (!notice || now.getTime() >= new Date(notice.startsAt).getTime()) return null;
  return notice;
}

/** M27: the `billing_notices.key` of a window's email: both UTC instants, so a changed end is a new email. 49 characters. */
export function maintenanceKey(window: MaintenanceNotice): string {
  return `${window.startsAt}/${window.endsAt}`;
}

/** M27: the instants `maintenanceKey` wrote; null for any other string. */
export function parseMaintenanceKey(key: string): { startsAt: Date; endsAt: Date } | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/.exec(key);
  if (!match) return null;
  const startsAt = new Date(match[1]!);
  const endsAt = new Date(match[2]!);
  return Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) ? null : { startsAt, endsAt };
}
