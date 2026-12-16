import type { SubscriptionStatusValue } from '@raseed/shared';

/**
 * M17-f (D-146 item 3): who may take the one full export. A READ_ONLY company (a lapsed paid company or a lapsed
 * trial) may take it without cancelling, as a CANCELLED one always could. The request (`requestExport`), the platform
 * serve (`exportCompany`) and the platform reset (`resetExport`) all call this one predicate so they cannot drift.
 *
 * Pass the RESOLVED status (`SubscriptionService.current()`), so a scheduled cancel that has not yet reached its
 * date is still ACTIVE here and gets no export, and one past its date is CANCELLED.
 *
 * TRIALING, ACTIVE and GRACE are refused with `BILLING_ACTION_UNAVAILABLE` reason `NOT_CANCELLED` (the reason string
 * shipped clients map; deliberately not renamed).
 */
export function exportAllowed(status: SubscriptionStatusValue): boolean {
  return status === 'READ_ONLY' || status === 'CANCELLED';
}
