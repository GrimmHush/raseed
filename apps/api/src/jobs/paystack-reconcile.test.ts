import type { ProviderTransaction } from '../billing/providers/payment-provider';
import { LOG_LINE_CAP } from './finding-summary';
import {
  comparePaystack,
  PAYSTACK_EDGE_MS,
  PAYSTACK_SETTLE_MS,
  PAYSTACK_WINDOW_MS,
  loggableReference,
  paystackInfoLines,
  summarizePaystack,
  UNAPPLIED_ALERT_MS,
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
  paymentId: `pay-${providerRef}`,
  providerRef,
  amountKes: 4500,
  paidAt: at(5 * HOUR),
  webhook: true,
  attemptCreatedAt: at(5 * HOUR + 60_000),
  ...over,
});

/** The counted findings alone. */
const findings = (...args: Parameters<typeof comparePaystack>) => comparePaystack(...args).findings;

describe('comparePaystack (C14, D-124)', () => {
  it('a clean run: every success has its payment at the same amount, nothing unapplied → no finding', () => {
    expect(findings([tx('r1'), tx('r2', { amountKes: 9000 })], [paid('r1'), paid('r2', { amountKes: 9000 })], [], WINDOW)).toEqual([]);
    expect(findings([], [], [], WINDOW)).toEqual([]);
  });

  it('PAID_NOT_RECORDED: a success at Paystack with no payments row for its reference', () => {
    expect(findings([tx('r1'), tx('r2')], [paid('r1')], [], WINDOW)).toEqual<PaystackFinding[]>([{ kind: 'PAID_NOT_RECORDED', reference: 'r2' }]);
  });

  it('a manual payment entered with the reference records it (any payment, not only a webhook one)', () => {
    expect(findings([tx('r1')], [paid('r1', { webhook: false, attemptCreatedAt: null })], [], WINDOW)).toEqual([]);
  });

  it('a success paid in the last settle minutes is not judged yet (its webhook may be in flight): ±1 ms', () => {
    const edge = PAYSTACK_SETTLE_MS;
    expect(findings([tx('r1', { paidAt: at(edge - 1) })], [], [], WINDOW)).toEqual([]);
    expect(findings([tx('r1', { paidAt: at(edge) })], [], [], WINDOW)).toEqual([{ kind: 'PAID_NOT_RECORDED', reference: 'r1' }]);
    // No paid_at at all: judged (nothing says it is recent).
    expect(findings([tx('r1', { paidAt: null })], [], [], WINDOW)).toEqual([{ kind: 'PAID_NOT_RECORDED', reference: 'r1' }]);
  });

  it('AMOUNT_MISMATCH: the recorded amount differs, two payments for one reference, or not KES', () => {
    expect(findings([tx('r1')], [paid('r1', { amountKes: 4499 })], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
    expect(findings([tx('r1')], [paid('r1'), paid('r1', { webhook: false })], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
    expect(findings([tx('r1', { currency: 'USD' })], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
    // Paystack's amount may carry cents: 4500.5 is not 4500.
    expect(findings([tx('r1', { amountKes: 4500.5 })], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'AMOUNT_MISMATCH', reference: 'r1' }]);
  });

  it('UNAPPLIED: one finding per unapplied payment recorded in the last 48 h, whatever Paystack lists', () => {
    expect(
      findings([tx('r1')], [paid('r1')], [
        { paymentId: 'p1', invoiceId: 'i1', recordedAt: at(HOUR) },
        { paymentId: 'p2', invoiceId: 'i2', recordedAt: at(47 * HOUR) },
      ], WINDOW),
    ).toEqual([
      { kind: 'UNAPPLIED', paymentId: 'p1', invoiceId: 'i1' },
      { kind: 'UNAPPLIED', paymentId: 'p2', invoiceId: 'i2' },
    ]);
  });

  it('RECORDED_NOT_PAID: a webhook payment whose reference Paystack does not list as a success', () => {
    expect(findings([], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    // FAILED and PENDING are never a success: the payment is still not paid at Paystack.
    for (const status of ['FAILED', 'PENDING'] as const) {
      expect(findings([tx('r1', { status })], [paid('r1')], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    }
    // A manual payment is never judged against Paystack (its reference is a bank's, or anything).
    expect(findings([], [paid('BANK-1', { webhook: false, attemptCreatedAt: null })], [], WINDOW)).toEqual([]);
  });

  it('FAILED and PENDING transactions alone are never a finding', () => {
    expect(findings([tx('r1', { status: 'FAILED' }), tx('r2', { status: 'PENDING' })], [], [], WINDOW)).toEqual([]);
  });

  describe('RECORDED_NOT_PAID is judged only well inside the window (either date Paystack filters by is covered)', () => {
    const edge = PAYSTACK_EDGE_MS;
    const oldest = PAYSTACK_WINDOW_MS - edge;
    it(`paid at least ${edge / HOUR} h after the window opens: ±1 ms`, () => {
      // The attempt itself is inside, so only paidAt decides.
      const attemptCreatedAt = at(oldest);
      expect(findings([], [paid('r1', { paidAt: at(oldest + 1), attemptCreatedAt: at(oldest - 1) })], [], WINDOW)).toEqual([]);
      expect(findings([], [paid('r1', { paidAt: at(oldest), attemptCreatedAt })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    });
    it(`its attempt (Paystack's created date) at least ${edge / HOUR} h after the window opens: ±1 ms`, () => {
      expect(findings([], [paid('r1', { attemptCreatedAt: at(oldest + 1) })], [], WINDOW)).toEqual([]);
      expect(findings([], [paid('r1', { attemptCreatedAt: at(oldest) })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
      // No attempt found: not judged (the webhook found one, so this is no payment to judge).
      expect(findings([], [paid('r1', { attemptCreatedAt: null })], [], WINDOW)).toEqual([]);
    });
    it('paid at least the settle minutes before the list was read: ±1 ms', () => {
      expect(findings([], [paid('r1', { paidAt: at(PAYSTACK_SETTLE_MS - 1) })], [], WINDOW)).toEqual([]);
      expect(findings([], [paid('r1', { paidAt: at(PAYSTACK_SETTLE_MS) })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    });
    it('the judged span is more than a day, so the daily run judges every payment at least once', () => {
      expect(PAYSTACK_WINDOW_MS - PAYSTACK_EDGE_MS - PAYSTACK_SETTLE_MS).toBeGreaterThan(24 * HOUR);
    });
  });

  it('UNAPPLIED older than 48 h is informational, not a finding (fix round 1): 47 h counts, 48 h and 49 h do not, ±1 ms', () => {
    const u = (id: string, ms: number) => ({ paymentId: id, invoiceId: `inv-${id}`, recordedAt: at(ms) });
    const result = comparePaystack([], [], [u('p47', 47 * HOUR), u('p49', 49 * HOUR), u('edge-in', UNAPPLIED_ALERT_MS - 1), u('edge-out', UNAPPLIED_ALERT_MS)], WINDOW);
    expect(result.findings).toEqual([
      { kind: 'UNAPPLIED', paymentId: 'p47', invoiceId: 'inv-p47' },
      { kind: 'UNAPPLIED', paymentId: 'edge-in', invoiceId: 'inv-edge-in' },
    ]);
    expect(result.olderUnapplied).toEqual(['p49', 'edge-out']);
    expect(result.refunded).toEqual([]);
  });

  it('a reversed transaction of a payment that never applied is a refund, not RECORDED_NOT_PAID (fix round 1)', () => {
    const unapplied = [{ paymentId: 'pay-r1', invoiceId: 'i1', recordedAt: at(100 * HOUR) }];
    const result = comparePaystack([tx('r1', { status: 'REVERSED' })], [paid('r1')], unapplied, WINDOW);
    expect(result.findings).toEqual([]);
    expect(result.refunded).toEqual([{ reference: 'r1', paymentId: 'pay-r1' }]);
    expect(result.olderUnapplied).toEqual(['pay-r1']);
    // Reversed but the payment APPLIED: money the app counted is gone, still RECORDED_NOT_PAID.
    expect(comparePaystack([tx('r1', { status: 'REVERSED' })], [paid('r1')], [], WINDOW)).toEqual({
      findings: [{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }],
      olderUnapplied: [],
      refunded: [],
    });
    // Unapplied but not reversed: still RECORDED_NOT_PAID.
    expect(findings([], [paid('r1')], unapplied, WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
  });

  describe('refunds recorded with billing:refund (M17c, C8)', () => {
    const reversed = tx('r1', { status: 'REVERSED' });
    it('a reversed transaction whose payment has its full amount refunded on record is matched', () => {
      expect(comparePaystack([reversed], [paid('r1', { refundedKes: 4500 })], [], WINDOW)).toEqual({ findings: [], olderUnapplied: [], refunded: [] });
      // Two payments under one reference: their refunds together must cover both.
      expect(findings([reversed], [paid('r1', { paymentId: 'a', amountKes: 2000, refundedKes: 2000 }), paid('r1', { paymentId: 'b', amountKes: 2500, refundedKes: 2500 })], [], WINDOW)).toEqual([]);
    });
    it('a reversed transaction without a full refund on record is still RECORDED_NOT_PAID (a person looks at it)', () => {
      for (const refundedKes of [0, 1, 4499]) {
        expect(findings([reversed], [paid('r1', { refundedKes })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
      }
      expect(findings([reversed], [paid('r1', { paymentId: 'a', amountKes: 2000, refundedKes: 2000 }), paid('r1', { paymentId: 'b', amountKes: 2500, refundedKes: 0 })], [], WINDOW)).toEqual([
        { kind: 'RECORDED_NOT_PAID', reference: 'r1' },
      ]);
    });
    it('a partial refund Paystack still reports as a success at the amount paid is matched', () => {
      expect(findings([tx('r1')], [paid('r1', { refundedKes: 1000 })], [], WINDOW)).toEqual([]);
    });
    it('a full refund on record does not hide a transaction that is not reversed: missing from the list is still RECORDED_NOT_PAID', () => {
      expect(findings([], [paid('r1', { refundedKes: 4500 })], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
    });
  });

  it('a resolved unapplied payment (M16, ruling 36) is neither a finding, nor older, nor refunded, at any age', () => {
    const u = (id: string, ms: number, resolved: boolean) => ({ paymentId: id, invoiceId: `inv-${id}`, recordedAt: at(ms), resolved });
    const result = comparePaystack([], [], [u('new-open', HOUR, false), u('new-done', HOUR, true), u('old-open', 72 * HOUR, false), u('old-done', 72 * HOUR, true)], WINDOW);
    expect(result.findings).toEqual([{ kind: 'UNAPPLIED', paymentId: 'new-open', invoiceId: 'inv-new-open' }]);
    expect(result.olderUnapplied).toEqual(['old-open']);
    // Resolved because Paystack refunded it: not listed as refunded, and never RECORDED_NOT_PAID (it is still unapplied).
    const refunded = comparePaystack([tx('r1', { status: 'REVERSED' })], [paid('r1')], [{ paymentId: 'pay-r1', invoiceId: 'i1', recordedAt: at(HOUR), resolved: true }], WINDOW);
    expect(refunded).toEqual({ findings: [], olderUnapplied: [], refunded: [] });
  });

  it('a reference listed twice is judged once', () => {
    expect(findings([tx('r1'), tx('r1')], [], [], WINDOW)).toEqual([{ kind: 'PAID_NOT_RECORDED', reference: 'r1' }]);
    expect(findings([tx('r1'), tx('r1')], [paid('r1')], [], WINDOW)).toEqual([]);
    expect(findings([], [paid('r1'), paid('r1')], [], WINDOW)).toEqual([{ kind: 'RECORDED_NOT_PAID', reference: 'r1' }]);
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

  it('a reference with other characters, or longer than 100, is logged as its length only (fix round 1)', () => {
    expect(loggableReference('rsd_ab_1')).toBe('rsd_ab_1');
    expect(loggableReference('A.b-c_d=9')).toBe('A.b-c_d=9');
    for (const odd of ['jane@example.com', 'two words', 'x'.repeat(101), 'line\nbreak', '']) expect(loggableReference(odd)).toBe(`<invalid len=${odd.length}>`);
    const { lines, event } = summarizePaystack(null, [{ kind: 'UNKNOWN_REFERENCE', reference: 'jane@example.com' }]);
    expect(lines).toEqual(['paystack mismatch company=none kind=UNKNOWN_REFERENCE reference=<invalid len=16>']);
    expect(event).toBe('paystack mismatch company=none findings=1 ids=1 kinds=UNKNOWN_REFERENCE:1 first=<invalid len=16>');
  });
});

describe('paystackInfoLines (fix round 1)', () => {
  it('nothing informational: no line', () => {
    expect(paystackInfoLines('c', { olderUnapplied: [], refunded: [] })).toEqual([]);
  });

  it('older unapplied payments: ONE line with the count and the first 10 ids; a line per refund', () => {
    const older = Array.from({ length: 12 }, (_, i) => `p${i}`);
    expect(paystackInfoLines('c', { olderUnapplied: older, refunded: [{ reference: 'r1', paymentId: 'q1' }] })).toEqual([
      `paystack info company=c unapplied older than 48 h (not counted; resolve in the platform console): count=12 first=${older.slice(0, 10).join(',')} (+2 more)`,
      'paystack info company=c refunded (unapplied payment reversed at Paystack; not counted) reference=r1 payment=q1',
    ]);
  });
});
