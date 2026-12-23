import { Clock } from '../common/clock';
import { PaymentsService, VERIFY_INTERVAL_MS } from './payments.service';

/** A Clock the test moves. */
class TestClock extends Clock {
  constructor(public at: number) {
    super();
  }
  override now(): Date {
    return new Date(this.at);
  }
}

type Slots = { takeVerifySlot(attemptId: string, nowMs: number): boolean };

describe('PaymentsService verify rate map (M15, C21, D-123)', () => {
  const build = () => {
    const clock = new TestClock(Date.UTC(2027, 2, 1));
    const service = new PaymentsService({} as never, {} as never, {} as never, clock);
    return { service, slots: service as unknown as Slots, clock };
  };

  it('one provider call per attempt per 10 s', () => {
    const { slots } = build();
    const t0 = Date.UTC(2027, 2, 1);
    expect(slots.takeVerifySlot('a', t0)).toBe(true);
    expect(slots.takeVerifySlot('a', t0 + VERIFY_INTERVAL_MS - 1)).toBe(false);
    expect(slots.takeVerifySlot('b', t0 + 1)).toBe(true);
    expect(slots.takeVerifySlot('a', t0 + VERIFY_INTERVAL_MS)).toBe(true);
  });

  it('stays bounded: stamps older than the interval are evicted on every insert', () => {
    const { service, slots } = build();
    const t0 = Date.UTC(2027, 2, 1);
    for (let i = 0; i < 1_000; i++) slots.takeVerifySlot(`old-${i}`, t0);
    expect(service.verifyStampCount()).toBe(1_000);
    slots.takeVerifySlot('fresh', t0 + VERIFY_INTERVAL_MS);
    expect(service.verifyStampCount()).toBe(1);
  });

  it('never holds more than 10,000 stamps, even within one interval (the oldest go first)', () => {
    const { service, slots } = build();
    const t0 = Date.UTC(2027, 2, 1);
    for (let i = 0; i < 10_050; i++) expect(slots.takeVerifySlot(`a-${i}`, t0)).toBe(true);
    expect(service.verifyStampCount()).toBe(10_000);
    // The first ones were evicted, so they may be asked about again; a recent one may not.
    expect(slots.takeVerifySlot('a-0', t0)).toBe(true);
    expect(slots.takeVerifySlot('a-10049', t0)).toBe(false);
  });

  it('a stamp in the Clock future (the clock moved back) is evicted rather than blocking for ever', () => {
    const { slots } = build();
    const t0 = Date.UTC(2027, 2, 1);
    expect(slots.takeVerifySlot('a', t0 + 60_000)).toBe(true);
    expect(slots.takeVerifySlot('a', t0)).toBe(true);
  });
});
