import type { ProviderTransaction } from '../billing/providers/payment-provider';
import { attemptsToRecord, CARD_FAILED_SETTLE_MS, failedReferences, failuresToMail, FAILED_MAIL_WINDOW_MS, FAILED_SETTLE_MS, type RecordedFailure } from './payment-failed';

const NOW = new Date('2027-01-10T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const tx = (reference: string, status: ProviderTransaction['status'], reason: string | null = null): ProviderTransaction => ({
  reference,
  status,
  amountKes: 1000,
  currency: 'KES',
  paidAt: status === 'SUCCESS' ? ago(60_000) : null,
  reason,
});

describe('failedReferences', () => {
  it('keeps the failed references with their first reason, and nothing paid, pending or reversed', () => {
    const failed = failedReferences([
      tx('rsd_a_1', 'FAILED', 'Declined'),
      tx('rsd_a_1', 'FAILED', 'later'),
      tx('rsd_b_1', 'SUCCESS'),
      tx('rsd_c_1', 'PENDING'),
      tx('rsd_d_1', 'REVERSED'),
      tx('rsd_e_1', 'FAILED'),
    ]);
    expect([...failed]).toEqual([
      ['rsd_a_1', 'Declined'],
      ['rsd_e_1', null],
    ]);
  });

  it('leaves out a reference the list also shows as paid or reversed (fix-wave ruling 23)', () => {
    const failed = failedReferences([
      tx('rsd_a_1', 'FAILED', 'Declined'),
      tx('rsd_a_1', 'SUCCESS'),
      tx('rsd_b_1', 'REVERSED'),
      tx('rsd_b_1', 'FAILED'),
      tx('rsd_c_1', 'FAILED'),
    ]);
    expect([...failed.keys()]).toEqual(['rsd_c_1']);
  });
});

describe('attemptsToRecord (plan ruling 14)', () => {
  const failed = new Map<string, string | null>([['rsd_x_1', 'Abandoned']]);
  const base = { providerRef: 'rsd_x_1', createdAt: ago(FAILED_SETTLE_MS), method: 'MPESA', hasOutcome: false, invoiceOpen: true };

  it('records a listed failure of an attempt at least an hour old, with no outcome, on an open invoice', () => {
    expect(attemptsToRecord([base], failed, NOW)).toEqual([{ providerRef: 'rsd_x_1', reason: 'Abandoned' }]);
  });

  it('records nothing younger than an hour, already decided, on a closed invoice, or not listed as failed', () => {
    expect(attemptsToRecord([{ ...base, createdAt: ago(FAILED_SETTLE_MS - 1) }], failed, NOW)).toEqual([]);
    expect(attemptsToRecord([{ ...base, hasOutcome: true }], failed, NOW)).toEqual([]);
    expect(attemptsToRecord([{ ...base, invoiceOpen: false }], failed, NOW)).toEqual([]);
    expect(attemptsToRecord([{ ...base, providerRef: 'rsd_y_1' }], failed, NOW)).toEqual([]);
  });

  it('a card attempt (or one with no method) waits a day: none at 2 hours, recorded at 25 (fix-wave ruling 22)', () => {
    for (const method of ['CARD', null]) {
      expect(attemptsToRecord([{ ...base, method, createdAt: ago(2 * FAILED_SETTLE_MS) }], failed, NOW)).toEqual([]);
      expect(attemptsToRecord([{ ...base, method, createdAt: ago(CARD_FAILED_SETTLE_MS - 1) }], failed, NOW)).toEqual([]);
      expect(attemptsToRecord([{ ...base, method, createdAt: ago(25 * FAILED_SETTLE_MS) }], failed, NOW)).toEqual([{ providerRef: 'rsd_x_1', reason: 'Abandoned' }]);
    }
  });
});

describe('failuresToMail (plan rulings 13 and 15)', () => {
  const failure: RecordedFailure = {
    attemptId: 'a2',
    providerRef: 'rsd_inv_2',
    invoiceId: 'inv',
    source: 'VERIFY',
    recordedAt: ago(60_000),
    invoiceOpen: true,
  };
  const newest = new Map([['inv', 'rsd_inv_2']]);

  it('mails a VERIFY or WEBHOOK failure of the newest attempt on an open invoice, recorded in the last 3 days', () => {
    expect(failuresToMail([failure, { ...failure, attemptId: 'w', source: 'WEBHOOK' }], newest, NOW)).toEqual(['a2', 'w']);
    expect(failuresToMail([{ ...failure, recordedAt: ago(FAILED_MAIL_WINDOW_MS - 1) }], newest, NOW)).toEqual(['a2']);
  });

  it('never mails a refusal shown at once (INITIATE)', () => {
    expect(failuresToMail([{ ...failure, source: 'INITIATE' }], newest, NOW)).toEqual([]);
  });

  it('mails nothing once the invoice is paid or voided, once another attempt followed, or after 3 days', () => {
    expect(failuresToMail([{ ...failure, invoiceOpen: false }], newest, NOW)).toEqual([]);
    expect(failuresToMail([failure], new Map([['inv', 'rsd_inv_3']]), NOW)).toEqual([]);
    expect(failuresToMail([{ ...failure, recordedAt: ago(FAILED_MAIL_WINDOW_MS) }], newest, NOW)).toEqual([]);
  });
});
