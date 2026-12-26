import { describe, expect, it } from 'vitest';
import { AlertType, URGENT_ALERT_TYPES } from '@raseed/shared';
import { countBySeverity, SEVERITY_ORDER, severityOf, severityOfRow, totalOf } from './alertSeverity';

describe('alert severity', () => {
  it('gives every AlertType its tier', () => {
    const expected: Record<string, string> = {
      MIN_QTY: 'urgent',
      EXPIRED: 'urgent',
      PLAN_EXCEEDED: 'urgent',
      TRANSFER_OVERDUE: 'urgent',
      TRANSFER_SHORT: 'urgent',
      EXPIRY_SOON: 'attention',
      PLAN_REACHED: 'attention',
      PRICE_PENDING: 'followUp',
      EDIT_REQUESTS_PENDING: 'followUp',
      EDIT_REQUESTS_DECIDED: 'attention',
    };
    const types = Object.values(AlertType);
    expect(Object.keys(expected).sort()).toEqual([...types].sort());
    for (const type of types) expect.soft(severityOf(type), type).toBe(expected[type]);
  });

  it('agrees with the server on which types are urgent (D-223)', () => {
    expect(Object.values(AlertType).filter((type) => severityOf(type) === 'urgent').sort()).toEqual([...URGENT_ALERT_TYPES].sort());
  });

  it('orders the tiers most pressing first', () => {
    expect(SEVERITY_ORDER).toEqual(['urgent', 'attention', 'followUp']);
  });

  it('counts two of each tier', () => {
    const rows = [
      AlertType.MIN_QTY, AlertType.TRANSFER_SHORT,
      AlertType.EXPIRY_SOON, AlertType.PLAN_REACHED,
      AlertType.PRICE_PENDING, AlertType.EDIT_REQUESTS_PENDING,
    ].map((type) => ({ type }));
    const counts = countBySeverity(rows);
    expect(counts).toEqual({ urgent: 2, attention: 2, followUp: 2 });
    expect(totalOf(counts)).toBe(6);
  });

  it('counts a type this build does not know as one to check, never urgent', () => {
    expect(severityOfRow('FUTURE_THING')).toBe('attention');
    // Not fooled by names on the object prototype.
    expect(severityOfRow('toString')).toBe('attention');
    expect(countBySeverity([{ type: 'FUTURE_THING' }])).toEqual({ urgent: 0, attention: 1, followUp: 0 });
  });
});
