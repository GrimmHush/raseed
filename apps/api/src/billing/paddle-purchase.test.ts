import { changeCharge, checkoutItems, holds, purchaseOf, withTrialDays } from './paddle-purchase';

const products = { BASIC: 'pro_b', PROFESSIONAL: 'pro_p', ENTERPRISE: 'pro_e', EXTRA_SEAT: 'pro_s', EXTRA_PROJECT: 'pro_x' };
const prices = { monthlyPriceUsd: 75, annualPriceUsd: 750, extraSeatPriceUsd: 15, extraProjectPriceUsd: 40 };
const line = (productId: string, quantity: number, interval: string | null = 'month') => ({ productId, quantity, interval });

describe('checkoutItems (M31, D-201)', () => {
  it('prices a month in cents, and leaves out add-ons the company does not have', () => {
    const items = checkoutItems({ planId: 'BASIC', interval: 'MONTHLY', extraSeats: 2, extraProjects: 0 }, prices, products);
    expect(items.map((i) => [i.productId, i.quantity, i.unitMinor, i.interval])).toEqual([
      ['pro_b', 1, 7_500, 'month'],
      ['pro_s', 2, 1_500, 'month'],
    ]);
  });

  it('a year is the annual plan price and twelve months of each add-on', () => {
    const items = checkoutItems({ planId: 'BASIC', interval: 'ANNUAL', extraSeats: 1, extraProjects: 3 }, prices, products);
    expect(items.map((i) => [i.productId, i.quantity, i.unitMinor, i.interval])).toEqual([
      ['pro_b', 1, 75_000, 'year'],
      ['pro_s', 1, 18_000, 'year'],
      ['pro_x', 3, 48_000, 'year'],
    ]);
  });
});

describe('purchaseOf (M31, D-201)', () => {
  it('reads back what a checkout sold', () => {
    const purchase = { planId: 'PROFESSIONAL', interval: 'ANNUAL', extraSeats: 4, extraProjects: 1 } as const;
    expect(purchaseOf(checkoutItems(purchase, prices, products), products)).toEqual(purchase);
  });

  it.each([
    ['nothing', []],
    ['no plan', [line('pro_s', 1)]],
    ['two plans', [line('pro_b', 1), line('pro_p', 1)]],
    ['a plan twice', [line('pro_b', 2)]],
    ['a product that is not ours', [line('pro_b', 1), line('pro_other', 1)]],
    ['a plan change with a credited line', [line('pro_p', 1), line('pro_b', -1)]],
    ['a credited add-on', [line('pro_b', 1), line('pro_s', -1)]],
    ['mixed intervals', [line('pro_b', 1), line('pro_s', 1, 'year')]],
    ['a one-time charge', [line('pro_b', 1, null)]],
    ['a weekly plan', [line('pro_b', 1, 'week')]],
  ])('is null for %s', (_label, items) => {
    expect(purchaseOf(items, products)).toBeNull();
  });
});

describe('holds (M31, D-203)', () => {
  const purchase = { planId: 'BASIC', interval: 'MONTHLY', extraSeats: 2, extraProjects: 0 } as const;
  const [plan, seats] = [line('pro_b', 1), line('pro_s', 2)];
  it.each([
    ['the same items in any order', [seats, plan], true],
    ['one line per seat', [plan, line('pro_s', 1), line('pro_s', 1)], true],
    ['fewer seats', [plan, line('pro_s', 1)], false],
    ['another plan', [line('pro_p', 1), seats], false],
    ['something else as well', [plan, seats, line('pro_other', 1)], false],
    ['the same items billed yearly', [line('pro_b', 1, 'year'), line('pro_s', 2, 'year')], false],
  ])('%s: %s', (_label, items, same) => {
    expect(holds(items, purchase, products)).toBe(same);
  });
});

describe('changeCharge (D-227)', () => {
  const period = { startsAt: new Date('2027-03-01T00:00:00Z'), endsAt: new Date('2027-03-31T00:00:00Z') };
  const half = new Date('2027-03-16T00:00:00Z');
  const items = (interval: 'MONTHLY' | 'ANNUAL', extraSeats = 0) => checkoutItems({ planId: 'BASIC', interval, extraSeats, extraProjects: 0 }, prices, products);

  it.each([
    ['one more seat pays for the rest of the period only', items('MONTHLY'), items('MONTHLY', 1), half, 750],
    ['a year costs its full price less the unused half month', items('MONTHLY'), items('ANNUAL'), half, 75_000 - 3_750],
    ['the unused part counts the add-ons too', items('MONTHLY', 2), items('ANNUAL', 2), half, 111_000 - 5_250],
    ['on the first day all of the month comes off', items('MONTHLY'), items('ANNUAL'), period.startsAt, 67_500],
    ['never more than the whole period, nor less than none of it', items('MONTHLY'), items('ANNUAL'), new Date('2027-02-01T00:00:00Z'), 67_500],
    ['after the period nothing comes off', items('MONTHLY'), items('ANNUAL'), new Date('2027-04-02T00:00:00Z'), 75_000],
  ])('%s', (_label, from, to, now, cents) => {
    expect(changeCharge(from, to, period, now)).toBe(cents);
  });
});

describe('withTrialDays (M31, D-201)', () => {
  const end = new Date('2027-04-01T00:00:00Z');
  const paid = new Date('2027-03-01T00:00:00Z');

  it('adds exactly the time left of the trial, and nothing when it is over or there was none', () => {
    expect(withTrialDays(end, new Date('2027-03-05T06:00:00Z'), paid)).toEqual(new Date('2027-04-05T06:00:00Z'));
    for (const trial of [null, paid, new Date('2027-02-01T00:00:00Z')]) expect(withTrialDays(end, trial, paid)).toEqual(end);
  });
});
