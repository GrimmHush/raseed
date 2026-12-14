import type { ProviderTransaction } from '../billing/providers/payment-provider';
import { LOG_LINE_CAP } from './finding-summary';
import {
  comparePaystack,
  PAYSTACK_EDGE_MS,
  PAYSTACK_SETTLE_MS,
  PAYSTACK_WINDOW_MS,
  summarizePaystack,
  type PaystackFinding,
  type ReconcilePayment,
} from './paystack-reconcile';

/**
 * The pure Paystack-vs-payments comparison (checklist 13, O2, C14, D-124). Each case starts from a clean pair (a
 * Paystack success and its webhook payment) and breaks one thing, expecting exactly that one finding.
 */
const TO = new Date('2027-03-03T00:00:00.000Z');
const FROM = new Date(TO.getTime() - PAYSTACK_WINDOW_MS);
const WINDOW = { from: FROM, to: TO };
const at = (msBeforeTo: number) => new Date(TO.getTime() - msBeforeTo);
const HOUR = 3_600_000;

const tx = (reference: string, over: Partial<ProviderTransaction> = {}): ProviderTransaction => ({
  reference,
  status: 'SUCCESS',
  amountKes: 4500,
  currency: 'KES',
  paidAt: at(5 * HOUR),
  reason: null,
  ...over,
});
const paid = (providerRef: string, over: Partial<ReconcilePayment> = {}): ReconcilePayment => ({
  providerRef,
  amountKes: 4500,
  paidAt: at(5 * HOUR),
  webhook: true,
  attemptCreatedAt: at(5 * HOUR + 60_000),
  ...over,
});

describe('comparePaystack (C14, D-124)', () => {
  it('a clean run: every success has its payment at the same amount, nothing unapplied → no finding', () => {
    expect(comparePaystack([tx('r1'), tx('r2', { amountKes: 9000 })], [paid('r1'), paid('r2', { amountKes: 9000 })], [], WINDOW)).toEqual([]);
    expect(comparePaystack([], [], [], WINDOW)).toEqual([]);
  });

  it('PAID_NOT_RECORDED: a success at Paystack with no payments row for its reference', () => {
    expect(comparePaystack([tx('r1'), tx('r2')], [paid('r1')], [], WINDOW)).toEqual<PaystackFinding[]>([{ kind: 'PAID_NOT_RECORDED', reference: 'r2' }]);
  });

  it('a manual payment entered with the reference records it (any payment, not only a webhook one)', () => {
    expect(comparePaystack([tx('r1')], [paid('r1', { webhook: false, attemptCreatedAt: null })], [], WINDOW)).toEqual([]);
  });

  it('a success paid in the last settle minutes is not judged yet (its webhook may be in flight): ±1 ms', () => {
    const edge = PAYSTACK_SETTLE_MS;
    expect(comparePaystack([tx('r1', { paidAt: at(edge - 1) })], [], [], WINDOW)).toEqual([]);
    expect(comparePaystack([tx('r1', { paidAt: at(edge) })], [], [], WINDOW)).toEqual([{ kind: 'PAID_NOT_RECORDED', reference: 'r1' }]);
    // No paid_at at all: judged (nothing says it is recent).
    expect(comparePaystack([tx('r1', { paidAt: null })], [], [], WINDOW)).toEqual([{ kind: 'PAID_NOT_RECORDED', reference: 'r1' }]);
  });

  it('AMOUNT_MISMATCH: the recorded amount differs, two payments for one reference, or not KES', () => {
    expect(comparePaystack([tx('r1')], [paid('r1', { amountKes: 4499 })], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
    expect(comparePaystack([tx('r1')], [paid('r1'), paid('r1', { webhook: false })], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
    expect(comparePaystack([tx('r1', { currency: 'USD' })], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
    // Paystack's amount may carry cents: 4500.5 is not 4500.
    expect(comparePaystack([tx('r1', { amountKes: 4500.5 })], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
  });

  it('UNAPPLIED: one finding per unapplied payment, whatever Paystack lists', () => {
    expect(
      comparePaystack([tx('r1')], [paid('r1')], [
        { paymentId: 'p1', invoiceId: 'i1' },
        { paymentId: 'p2', invoiceId: 'i2' },
      ], WINDOW),
    ).toEqual([
      { kind: 'UNAPPLIED', paymentId: 'p1', invoiceId: 'i1' },
      { kind: 'UNAPPLIED', paymentId: 'p2', invoiceId: 'i2' },
    ]);
  });

  it('RECORDED_NOT_PAID: a webhook payment whose reference Paystack does not list as a success', () => {
    expect(comparePaystack([], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    // FAILED and PENDING are never a success: the payment is still not paid at Paystack.
    for (const status of ['FAILED', 'PENDING'] as const) {
      expect(comparePaystack([tx('r1', { status })], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    }
    // A manual payment is never judged against Paystack (its reference is a bank's, or anything).
    expect(comparePaystack([], [paid('BANK-1', { webhook: false, attemptCreatedAt: null })], [], WINDOW)).toEqual([]);
  });

  it('FAILED and PENDING transactions alone are never a finding', () => {
    expect(comparePaystack([tx('r1', { status: 'FAILED' }), tx('r2', { status: 'PENDING' })], [], [], WINDOW)).toEqual([]);
  });

  describe('RECORDED_NOT_PAID is judged only well inside the window (either date Paystack filters by is covered)', () => {
    const edge = PAYSTACK_EDGE_MS;
    const oldest = PAYSTACK_WINDOW_MS - edge;
    it(`paid at least ${edge / HOUR} h after the window opens: ±1 ms`, () => {
      // The attempt itself is inside, so only paidAt decides.
      const attemptCreatedAt = at(oldest);
      expect(comparePaystack([], [paid('r1', { paidAt: at(oldest + 1), attemptCreatedAt: at(oldest - 1) })], [], WINDOW)).toEqual([]);
      expect(comparePaystack([], [paid('r1', { paidAt: at(oldest), attemptCreatedAt })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    });
    it(`its attempt (Paystack's created date) at least ${edge / HOUR} h after the window opens: ±1 ms`, () => {
      expect(comparePaystack([], [paid('r1', { attemptCreatedAt: at(oldest + 1) })], [], WINDOW)).toEqual([]);
      expect(comparePaystack([], [paid('r1', { attemptCreatedAt: at(oldest) })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
      // No attempt found: not judged (the webhook found one, so this is no payment to judge).
      expect(comparePaystack([], [paid('r1', { attemptCreatedAt: null })], [], WINDOW)).toEqual([]);
    });
    it('paid at least the settle minutes before the list was read: ±1 ms', () => {
      expect(comparePaystack([], [paid('r1', { paidAt: at(PAYSTACK_SETTLE_MS - 1) })], [], WINDOW)).toEqual([]);
      expect(comparePaystack([], [paid('r1', { paidAt: at(PAYSTACK_SETTLE_MS) })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    });
    it('the judged span is more than a day, so the daily run judges every payment at least once', () => {
      expect(PAYSTACK_WINDOW_MS - PAYSTACK_EDGE_MS - PAYSTACK_SETTLE_MS).toBeGreaterThan(24 * HOUR);
    });
  });

  it('a reference listed twice is judged once', () => {
    expect(comparePaystack([tx('r1'), tx('r1')], [], [], WINDOW)).toEqual([{ kind: 'PAID_NOT_RECORDED', reference: 'r1' }]);
    expect(comparePaystack([tx('r1'), tx('r1')], [paid('r1')], [], WINDOW)).toEqual([]);
    expect(comparePaystack([], [paid('r1'), paid('r1')], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
  });
});

describe('summarizePaystack (bounded alerts, the ledger job shape)', () => {
  it('nothing: no line, no event', () => {
    expect(summarizePaystack('c', [])).toEqual({ lines: [], event: null });
  });

  it('one line per finding naming the company; one event with counts by kind and ids only', () => {
    const { lines, event } = summarizePaystack('c', [
      { kind: 'PAID_NOT_RECORDED', reference: 'r1' },
      { kind: 'UNAPPLIED', paymentId: 'p1', invoiceId: 'i1' },
    ]);
    expect(lines).toEqual(['paystack mismatch company=c kind=PAID_NOT_RECORDED reference=r1', 'paystack mismatch company=c kind=UNAPPLIED payment=p1 invoice=i1']);
    expect(event).toBe('paystack mismatch company=c findings=2 ids=2 kinds=PAID_NOT_RECORDED:1,UNAPPLIED:1 first=r1,p1');
  });

  it('no company (UNKNOWN_REFERENCE): the line and the event say so', () => {
    const { lines, event } = summarizePaystack(null, [{ kind: 'UNKNOWN_REFERENCE', reference: 'ext_1' }]);
    expect(lines).toEqual(['paystack mismatch company=none kind=UNKNOWN_REFERENCE reference=ext_1']);
    expect(event).toBe('paystack mismatch company=none findings=1 ids=1 kinds=UNKNOWN_REFERENCE:1 first=ext_1');
  });

  it(`many: ${LOG_LINE_CAP} lines and a count of the rest, one event naming the first 10`, () => {
    const many: PaystackFinding[] = Array.from({ length: 230 }, (_, i) => ({ kind: 'UNAPPLIED', paymentId: `p${i}`, invoiceId: 'i' }));
    const { lines, event } = summarizePaystack('c', many);
    expect(lines).toHaveLength(LOG_LINE_CAP + 1);
    expect(lines[LOG_LINE_CAP]).toBe('paystack mismatch company=c: 30 more not logged (230 in all)');
    expect(event).toBe(
      `paystack mismatch company=c findings=230 ids=230 kinds=UNAPPLIED:230 first=${Array.from({ length: 10 }, (_, i) => `p${i}`).join(',')} (+220 more)`,
    );
  });
});
