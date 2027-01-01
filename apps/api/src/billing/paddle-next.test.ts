import { applyAccepted, applyStep, nextOf, purchaseFrom, sameHolding, storedNext, withoutRaised, type Holding } from './paddle-next';

const today: Holding = { planId: 'PROFESSIONAL', interval: 'MONTHLY', extraProjects: 2, seats: { a: 1, b: 0 } };

describe('what the next payment changes (D-229)', () => {
  it('stores only what differs, and reads back to the same', () => {
    const next: Holding = { ...today, planId: 'BASIC', interval: 'ANNUAL', extraProjects: 0, seats: { a: 0, b: 0 } };
    const stored = storedNext(today, next);
    expect(stored).toEqual({ nextInterval: 'ANNUAL', nextChanges: { planId: 'BASIC', extraProjects: 0, seats: { a: 0 } } });
    expect(nextOf(today, stored)).toEqual(next);
    expect(storedNext(today, today)).toEqual({ nextInterval: null, nextChanges: null });
  });

  it('forgets the seats of a project archived meanwhile', () => {
    const next = nextOf({ ...today, seats: { b: 0 } }, { nextInterval: null, nextChanges: { seats: { a: 5 } } });
    expect(next.seats).toEqual({ b: 0 });
    expect(purchaseFrom(next)).toEqual({ planId: 'PROFESSIONAL', interval: 'MONTHLY', extraProjects: 2, extraSeats: 0 });
  });

  it('what starts now is there later too; what waits leaves today alone', () => {
    const now = applyStep(today, today, { kind: 'EXTRA_SEATS', projectId: 'a', qty: 2, when: 'NOW' });
    expect([now.now.seats.a, now.next.seats.a]).toEqual([3, 3]);
    const later = applyStep(today, today, { kind: 'EXTRA_PROJECTS', qty: 1, when: 'RENEWAL' });
    expect([later.now.extraProjects, later.next.extraProjects]).toEqual([2, 3]);
    const fewer = applyStep(today, today, { kind: 'FEWER_PROJECTS', qty: 1 });
    expect([fewer.now.extraProjects, fewer.next.extraProjects]).toEqual([2, 1]);
  });

  it('a plan that covers extra projects: they stay until the next payment, and never become more (D-231)', () => {
    const { now, next } = applyStep(today, today, { kind: 'PLAN', planId: 'ENTERPRISE', extraProjects: 0, when: 'NOW' });
    expect([now.planId, now.extraProjects, next.planId, next.extraProjects]).toEqual(['ENTERPRISE', 2, 'ENTERPRISE', 0]);
    expect(applyStep(today, today, { kind: 'PLAN', planId: 'ENTERPRISE', extraProjects: 9, when: 'NOW' }).next.extraProjects).toBe(2);
    // Back to today's plan while the larger one waits: the extra projects come back with it.
    expect(applyStep(today, next, { kind: 'PLAN', planId: 'PROFESSIONAL', extraProjects: 2, when: 'RENEWAL' }).next).toEqual(today);
  });

  it('a larger plan now with annual billing later: the plan today, both from the next payment', () => {
    const { now, next } = applyStep(today, today, { kind: 'PLAN', planId: 'ENTERPRISE', interval: 'ANNUAL', when: 'NOW' });
    expect(now).toMatchObject({ planId: 'ENTERPRISE', interval: 'MONTHLY' });
    expect(next).toMatchObject({ planId: 'ENTERPRISE', interval: 'ANNUAL' });
  });

  it('adding now keeps what already waits, and KEEP takes all of it back', () => {
    const waiting = applyStep(today, today, { kind: 'FEWER_SEATS', projectId: 'a', qty: 1 });
    const added = applyStep(waiting.now, waiting.next, { kind: 'EXTRA_PROJECTS', qty: 1, when: 'NOW' });
    expect(added.next).toMatchObject({ extraProjects: 3, seats: { a: 0 } });
    const kept = applyStep(added.now, added.next, { kind: 'KEEP' });
    expect(sameHolding(kept.now, kept.next)).toBe(true);
    expect(kept.now.extraProjects).toBe(3);
  });

  it('fewer seats, once accepted, never goes below none: the project may have come back from the archive without them (D-238)', () => {
    const none = { ...today, seats: { ...today.seats, a: 0 } };
    expect(applyAccepted(none, none, { kind: 'FEWER_SEATS', projectId: 'a', qty: 2 }).next.seats).toMatchObject({ a: 0 });
    // One being asked for goes below none, which is how it is refused.
    expect(applyStep(none, none, { kind: 'FEWER_SEATS', projectId: 'a', qty: 2 }).next.seats).toMatchObject({ a: -2 });
  });
});

describe('something lowered at once while other changes wait (D-229)', () => {
  it('a waiting number that is not smaller still is forgotten', () => {
    expect(withoutRaised({ extraProjects: 2, seats: { a: 2, b: 1 } }, { extraProjects: 0 })).toEqual({ seats: { a: 2, b: 1 } });
    expect(withoutRaised({ extraProjects: 2, seats: { a: 2, b: 1 } }, { seats: { a: 0 } })).toEqual({ extraProjects: 2, seats: { b: 1 } });
    expect(withoutRaised({ seats: { a: 2 } }, { seats: { a: 2 } })).toBeNull();
  });

  it('one that is smaller still keeps waiting', () => {
    expect(withoutRaised({ planId: 'BASIC', extraProjects: 0 }, { extraProjects: 1 })).toEqual({ planId: 'BASIC', extraProjects: 0 });
  });
});
