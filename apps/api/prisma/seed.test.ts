import { PLANS } from './seed';

describe('plan seed data', () => {
  it('matches the price table in HANDOVER section 5', () => {
    expect(PLANS).toEqual([
      { id: 'BASIC', monthlyPriceKes: 10_000, annualPriceKes: 100_000, maxProjects: 1, seatsPerProject: 3, extraSeatPriceKes: 2_000, extraProjectPriceKes: 5_000, monthlyPriceUsd: 75, annualPriceUsd: 750, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
      { id: 'PROFESSIONAL', monthlyPriceKes: 18_000, annualPriceKes: 180_000, maxProjects: 3, seatsPerProject: 3, extraSeatPriceKes: 2_000, extraProjectPriceKes: 5_000, monthlyPriceUsd: 140, annualPriceUsd: 1400, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
      { id: 'ENTERPRISE', monthlyPriceKes: 30_000, annualPriceKes: 300_000, maxProjects: 5, seatsPerProject: 3, extraSeatPriceKes: 2_000, extraProjectPriceKes: 5_000, monthlyPriceUsd: 230, annualPriceUsd: 2300, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 },
    ]);
  });

  it('prices the annual plan at ten times the monthly plan', () => {
    for (const plan of PLANS) {
      expect(plan.annualPriceKes).toBe(plan.monthlyPriceKes * 10);
    }
  });

  it('caps the enterprise project limit at 5 (M8)', () => {
    expect(PLANS.find((p) => p.id === 'ENTERPRISE')?.maxProjects).toBe(5);
  });
});
