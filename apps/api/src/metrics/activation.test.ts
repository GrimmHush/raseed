import { ACTIVATION } from '@raseed/shared';
import { activationMovementWhere, activationWindowEnd, COUNTED_MOVEMENT_SQL, COUNTED_MOVEMENT_WHERE } from './activation';

const SIGNUP = new Date('2027-03-01T10:15:00.000Z');

describe('activation (M18-b, D-170)', () => {
  it('the thresholds are the owner answers: 10 movements by STOREKEEPERs within 72 hours (O2, Q3)', () => {
    expect(ACTIVATION).toEqual({ movements: 10, windowHours: 72, role: 'STOREKEEPER' });
    expect(activationWindowEnd(SIGNUP).toISOString()).toBe('2027-03-04T10:15:00.000Z');
  });

  it('windowed: counted movements by a current STOREKEEPER, server createdAt in [signup, signup + 72 h)', () => {
    expect(activationMovementWhere(SIGNUP, { windowed: true })).toEqual({
      type: { not: 'VOID' },
      importJobId: null,
      replacesMovementId: null,
      editRequestId: null,
      createdBy: { role: 'STOREKEEPER' },
      createdAt: { gte: SIGNUP, lt: new Date('2027-03-04T10:15:00.000Z') },
    });
  });

  it('unwindowed (the dashboard progress): the same, with no time bound', () => {
    const where = activationMovementWhere(SIGNUP, { windowed: false });
    expect(where).not.toHaveProperty('createdAt');
    expect(where).toEqual({ ...COUNTED_MOVEMENT_WHERE, createdBy: { role: 'STOREKEEPER' } });
  });

  it('the SQL form names exactly the conditions of COUNTED_MOVEMENT_WHERE', () => {
    expect(Object.keys(COUNTED_MOVEMENT_WHERE).sort()).toEqual(['editRequestId', 'importJobId', 'replacesMovementId', 'type']);
    expect(COUNTED_MOVEMENT_SQL.values).toEqual([]);
    const clauses = COUNTED_MOVEMENT_SQL.sql.split(' AND ').sort();
    expect(clauses).toEqual(['m."editRequestId" IS NULL', 'm."importJobId" IS NULL', 'm."replacesMovementId" IS NULL', `m."type" <> 'VOID'`]);
    for (const [column, value] of Object.entries(COUNTED_MOVEMENT_WHERE)) {
      const expected = value === null ? `m."${column}" IS NULL` : `m."${column}" <> '${(value as { not: string }).not}'`;
      expect(clauses).toContain(expected);
    }
  });
});
