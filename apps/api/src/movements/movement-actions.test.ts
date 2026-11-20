import { MovementType, Role, type MovementTypeValue, type RoleValue } from '@raseed/shared';
import { actionsFor } from './movement-actions';

const HOUR = 3_600_000;
const MINUTE = 60_000;
const now = new Date(Date.UTC(2026, 10, 19, 12, 0, 0));
const CREATOR = 'creator-id';

function row(overrides: Partial<Parameters<typeof actionsFor>[0]> = {}): Parameters<typeof actionsFor>[0] {
  return {
    type: MovementType.RECEIPT,
    createdById: CREATOR,
    createdAt: new Date(now.getTime() - HOUR),
    editWindowFrom: null,
    voided: false,
    transferLineId: null,
    projectArchived: false,
    ...overrides,
  };
}

const actor = (role: RoleValue, userId = 'someone-else') => ({ userId, role });
const NOTHING = { void: false, correct: false, requestEdit: false };

describe('actionsFor (D-020)', () => {
  // H-R3: the service refuses writes in an archived project, so the card stops offering them.
  it.each([Role.STORES_MANAGER, Role.MANAGEMENT, Role.STOREKEEPER])('gives %s nothing on an archived project row', (role) => {
    expect(actionsFor(row({ projectArchived: true }), actor(role, CREATOR), now)).toEqual(NOTHING);
  });

  describe('the creator', () => {
    // occurredAt is not even an input: the window runs from createdAt alone (section 7.4), so a
    // movement back-dated a month is still the creator's to fix for 24h after they entered it.
    it('may void and correct at 23h59m after createdAt', () => {
      const r = row({ createdAt: new Date(now.getTime() - 23 * HOUR - 59 * MINUTE) });
      expect(actionsFor(r, actor(Role.STOREKEEPER, CREATOR), now)).toEqual({
        void: true,
        correct: true,
        requestEdit: false,
      });
    });

    it('may only request an edit at exactly 24h00m after createdAt', () => {
      const r = row({ createdAt: new Date(now.getTime() - 24 * HOUR) });
      expect(actionsFor(r, actor(Role.STOREKEEPER, CREATOR), now)).toEqual({
        void: false,
        correct: false,
        requestEdit: true,
      });
    });

    // Ruling R7: a correction's replacement is a fresh row with a fresh createdAt, but the movement's age is its
    // first entry. Without editWindowFrom, correcting at hour 23 would reopen the window for another 24h, forever.
    it('may only request an edit on a replacement whose editWindowFrom is 25h old, despite a fresh createdAt', () => {
      const r = row({ createdAt: new Date(now.getTime() - MINUTE), editWindowFrom: new Date(now.getTime() - 25 * HOUR) });
      expect(actionsFor(r, actor(Role.STOREKEEPER, CREATOR), now)).toEqual({
        void: false,
        correct: false,
        requestEdit: true,
      });
    });

    it('may still void and correct a replacement whose editWindowFrom is 23h old', () => {
      const r = row({ createdAt: new Date(now.getTime() - MINUTE), editWindowFrom: new Date(now.getTime() - 23 * HOUR) });
      expect(actionsFor(r, actor(Role.STOREKEEPER, CREATOR), now)).toEqual({
        void: true,
        correct: true,
        requestEdit: false,
      });
    });
  });

  it('gives another storekeeper nothing', () => {
    expect(actionsFor(row(), actor(Role.STOREKEEPER), now)).toEqual(NOTHING);
  });

  it('gives an accountant nothing, even on a row they somehow created', () => {
    expect(actionsFor(row(), actor(Role.ACCOUNTANT), now)).toEqual(NOTHING);
    expect(actionsFor(row(), actor(Role.ACCOUNTANT, CREATOR), now)).toEqual(NOTHING);
  });

  it('lets a stores manager void and correct any row, however old, without an edit request', () => {
    const old = row({ createdAt: new Date(now.getTime() - 30 * 24 * HOUR) });
    expect(actionsFor(old, actor(Role.STORES_MANAGER), now)).toEqual({ void: true, correct: true, requestEdit: false });
  });

  // Ruling R3: section 7.4 names MANAGEMENT for direct void only, and M1 gives it no entry route.
  it('lets MANAGEMENT void any row but never correct it', () => {
    const old = row({ createdAt: new Date(now.getTime() - 30 * 24 * HOUR) });
    expect(actionsFor(old, actor(Role.MANAGEMENT), now)).toEqual({ void: true, correct: false, requestEdit: false });
    expect(actionsFor(row(), actor(Role.MANAGEMENT, CREATOR), now)).toEqual({
      void: true,
      correct: false,
      requestEdit: false,
    });
  });

  describe('rows that cannot be voided give every role nothing', () => {
    const roles: RoleValue[] = [Role.STOREKEEPER, Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT];
    const cases: [string, Parameters<typeof actionsFor>[0]][] = [
      ['a transfer row (TRANSFER_OUT)', row({ type: MovementType.TRANSFER_OUT as MovementTypeValue, transferLineId: 'line' })],
      ['a transfer row (TRANSFER_IN)', row({ type: MovementType.TRANSFER_IN as MovementTypeValue, transferLineId: 'line' })],
      ['a VOID row', row({ type: MovementType.VOID as MovementTypeValue })],
      ['a voided row', row({ voided: true })],
    ];
    for (const [name, r] of cases) {
      it(name, () => {
        for (const role of roles) {
          expect(actionsFor(r, actor(role, CREATOR), now)).toEqual(NOTHING);
          expect(actionsFor(r, actor(role), now)).toEqual(NOTHING);
        }
      });
    }
  });
});
