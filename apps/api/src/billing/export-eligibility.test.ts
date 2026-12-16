import { SubscriptionStatus, type SubscriptionStatusValue } from '@raseed/shared';
import { exportAllowed } from './export-eligibility';

/** M17-f: the one predicate behind requestExport, exportCompany and resetExport. */
describe('exportAllowed', () => {
  it.each(Object.values(SubscriptionStatus) as SubscriptionStatusValue[])('%s', (status) => {
    expect(exportAllowed(status)).toBe(status === 'READ_ONLY' || status === 'CANCELLED');
  });
  it('covers READ_ONLY and CANCELLED, and refuses TRIALING, ACTIVE and GRACE', () => {
    expect(exportAllowed('READ_ONLY')).toBe(true);
    expect(exportAllowed('CANCELLED')).toBe(true);
    for (const s of ['TRIALING', 'ACTIVE', 'GRACE'] as const) expect(exportAllowed(s)).toBe(false);
  });
});
