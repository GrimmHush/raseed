/** `GET /alerts?only=counts` (D-210) for these alerts, as the API answers it: how many of each type, and no rows. */
export function alertCountsOf(alerts: ReadonlyArray<{ type: string }>) {
  const counts: Record<string, number> = {};
  for (const { type } of alerts) counts[type] = (counts[type] ?? 0) + 1;
  return { alerts: [], counts };
}
