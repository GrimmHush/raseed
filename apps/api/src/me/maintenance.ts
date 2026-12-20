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
