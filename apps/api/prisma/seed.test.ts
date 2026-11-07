import { PLANS } from './seed';

describe('plan seed data', () => {
  it('matches the price table in HANDOVER section 5', () => {
    expect(PLANS).toEqual([
      { id: 'BASIC', monthlyPriceKes: 10_000, annualPriceKes: 100_000, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 2_000 },
      { id: 'PROFESSIONAL', monthlyPriceKes: 18_000, annualPriceKes: 180_000, maxProjects: 3, seatsPerProject: 3, extraSeatPriceKes: 2_000 },
      { id: 'ENTERPRISE', monthlyPriceKes: 30_000, annualPriceKes: 300_000, maxProjects: null, seatsPerProject: 3, extraSeatPriceKes: 2_000 },
    ]);
  });

  it('prices the annual plan at ten times the monthly plan', () => {
    for (const plan of PLANS) {
      expect(plan.annualPriceKes).toBe(plan.monthlyPriceKes * 10);
    }
  });

  it('leaves the enterprise project limit unlimited', () => {
    expect(PLANS.find((p) => p.id === 'ENTERPRISE')?.maxProjects).toBeNull();
  });
});
