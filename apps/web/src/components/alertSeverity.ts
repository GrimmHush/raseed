import { AlertType, type AlertTypeValue } from '@raseed/shared';

/**
 * How pressing an alert is (M21, owner ruling 2026-12-18, amending HANDOVER 7.8 "all shown in red"): red is kept for
 * what needs acting on now, so a backlog of prices to enter no longer reads as an emergency.
 */
export type Severity = 'urgent' | 'attention' | 'followUp';

/** Most pressing first: the order of the banner's sentences and of the alerts page's tiers. */
export const SEVERITY_ORDER: Severity[] = ['urgent', 'attention', 'followUp'];

// Exhaustive: a new AlertType that is not given a tier here is a type error.
const SEVERITY: Record<AlertTypeValue, Severity> = {
  [AlertType.MIN_QTY]: 'urgent',
  [AlertType.EXPIRED]: 'urgent',
  [AlertType.PLAN_EXCEEDED]: 'urgent',
  [AlertType.TRANSFER_OVERDUE]: 'urgent',
  [AlertType.TRANSFER_SHORT]: 'urgent',
  [AlertType.EXPIRY_SOON]: 'attention',
  [AlertType.PLAN_REACHED]: 'attention',
  [AlertType.PRICE_PENDING]: 'followUp',
  [AlertType.EDIT_REQUESTS_PENDING]: 'followUp',
  [AlertType.EDIT_REQUESTS_DECIDED]: 'attention',
};

export function severityOf(type: AlertTypeValue): Severity {
  return SEVERITY[type];
}

/**
 * The tier of an alert row as the server sent it. A type this build does not know (a newer server) is something to
 * check: it is shown and counted, but not as urgent, since nothing here can say it is.
 */
export function severityOfRow(type: string): Severity {
  return Object.prototype.hasOwnProperty.call(SEVERITY, type) ? SEVERITY[type as AlertTypeValue] : 'attention';
}

export function countBySeverity(alerts: ReadonlyArray<{ type: string }>): Record<Severity, number> {
  const counts: Record<Severity, number> = { urgent: 0, attention: 0, followUp: 0 };
  for (const a of alerts) counts[severityOfRow(a.type)] += 1;
  return counts;
}

/** The same from the server's own count of each type. */
export function severityOfCounts(byType: Readonly<Record<string, number>>): Record<Severity, number> {
  const counts: Record<Severity, number> = { urgent: 0, attention: 0, followUp: 0 };
  for (const [type, n] of Object.entries(byType)) counts[severityOfRow(type)] += n;
  return counts;
}

export function totalOf(counts: Record<Severity, number>): number {
  return counts.urgent + counts.attention + counts.followUp;
}
