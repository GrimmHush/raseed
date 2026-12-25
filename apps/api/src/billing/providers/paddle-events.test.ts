import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PaddleEventUnreadableError, parsePaddleEvent } from './paddle-events';

type Body = { event_id: string; event_type: string; occurred_at: string; data: Record<string, unknown> };
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '__fixtures__', `paddle-${name}.json`), 'utf8')) as Body;
const withData = (body: Body, data: Record<string, unknown>): Body => ({ ...body, data: { ...body.data, ...data } });

describe('parsePaddleEvent (M31, D-201; bodies from the sandbox)', () => {
  it('a completed transaction is a payment, with the period it paid for and exact amounts', () => {
    expect(parsePaddleEvent(fixture('transaction-completed'))).toEqual({
      kind: 'PAYMENT',
      eventId: 'evt_01mafcphvtcdqcjezcx855wtsa',
      occurredAt: new Date('2026-12-22T17:27:31.962956Z'),
      transactionId: 'txn_01mafcnap8dsvjw6z50teq9zxn',
      subscriptionId: 'sub_01mafcph9t8z9zejt53tfcv7ha',
      reference: 'rsd_spike_1',
      invoiceNumber: '167235-10001',
      items: [
        { productId: 'pro_01maf6d7txg6xfrxp2dkva02xw', quantity: 1, interval: 'month' },
        { productId: 'pro_01maf6day876fxzgdgg4mpbxdt', quantity: 2, interval: 'month' },
      ],
      origin: 'api',
      changeId: null,
      currency: 'USD',
      netMinor: 10_500,
      taxMinor: 1_680,
      totalMinor: 12_180,
      period: { startsAt: new Date('2026-12-22T17:27:31.102Z'), endsAt: new Date('2027-01-22T17:27:31.102Z') },
      paidAt: new Date('2026-12-22T17:27:31.102Z'),
      card: null,
    });
  });

  describe('the card (D-221; statuses as the sandbox sends them)', () => {
    const pay = (status: string, last4: string) => ({ status, captured_at: null, method_details: { type: 'card', card: { type: 'visa', last4, expiry_month: 1, expiry_year: 2030, cardholder_name: 'A Name' } } });
    const cardOf = (payments: unknown[]) => parsePaddleEvent(withData(fixture('transaction-completed'), { payments }));

    it('is the one that paid, not the one refused beside it, and only its brand and last four digits', () => {
      expect(cardOf([pay('error', '0002'), pay('captured', '4242')])).toMatchObject({ card: { type: 'visa', last4: '4242' } });
      expect((cardOf([pay('captured', '4242')]) as { card: object }).card).toEqual({ type: 'visa', last4: '4242' });
    });

    it('is the new one when a card is changed, which is only authorized', () => {
      expect(cardOf([pay('authorized', '3184')])).toMatchObject({ card: { last4: '3184' } });
    });

    it.each([
      ['another way of paying', { type: 'paypal', card: null }],
      ['a shape we do not know', { type: 'card', card: { type: 'visa', last4: '4242424242424242' } }],
      ['none', undefined],
    ])('%s: no card, and the payment still counts', (_name, method_details) => {
      expect(cardOf([{ status: 'captured', captured_at: null, method_details }])).toMatchObject({ kind: 'PAYMENT', totalMinor: 12_180, card: null });
    });
  });

  it('a declined renewal carries no period, though Paddle has already moved its own to the unpaid month', () => {
    const body = fixture('subscription-past-due');
    expect(body.data.current_billing_period).toMatchObject({ ends_at: '2027-01-22T18:02:27.368Z' });
    const event = parsePaddleEvent(body);
    expect(event).toMatchObject({ kind: 'SUBSCRIPTION', status: 'past_due', reference: 'rsd_spike_2', cancelsAt: null });
    expect(event).not.toHaveProperty('period');
  });

  it('items are read by product, so a fixed-quantity price of its own still counts as extra users', () => {
    expect(parsePaddleEvent(fixture('subscription-past-due'))).toMatchObject({
      items: [
        { productId: 'pro_01maf6d7txg6xfrxp2dkva02xw', quantity: 1, interval: 'month' },
        { productId: 'pro_01maf6day876fxzgdgg4mpbxdt', quantity: 2, interval: 'month' },
      ],
    });
  });

  it('a scheduled cancellation is cancelsAt; a scheduled pause is not', () => {
    const body = fixture('subscription-cancel-scheduled');
    expect(parsePaddleEvent(body)).toMatchObject({ status: 'active', cancelsAt: new Date('2027-01-26T17:27:31Z'), nextBilledAt: null });
    expect(parsePaddleEvent(withData(body, { scheduled_change: { action: 'pause', effective_at: '2027-01-26T17:27:31Z' } }))).toMatchObject({ cancelsAt: null });
  });

  it('a refund is an adjustment with its status', () => {
    expect(parsePaddleEvent(fixture('adjustment-created'))).toMatchObject({ kind: 'ADJUSTMENT', action: 'refund', status: 'pending_approval', totalMinor: 12_180, taxMinor: 1_680 });
  });

  it.each([null, {}, { raseed_reference: 7 }, 'text', undefined])('custom_data %p reads as no reference, not as an error', (custom_data) => {
    expect(parsePaddleEvent(withData(fixture('transaction-completed'), { custom_data }))).toMatchObject({ kind: 'PAYMENT', reference: null });
  });

  it('a minimum charge names our change; any other custom data on a price reads as none', () => {
    const items = (custom_data: unknown) => [{ quantity: 1, price: { product_id: 'pro_s', billing_cycle: null, custom_data } }];
    const read = (custom_data: unknown) => parsePaddleEvent(withData(fixture('transaction-completed'), { origin: 'subscription_charge', items: items(custom_data) }));
    expect(read({ raseed_change: 'c1' })).toMatchObject({ origin: 'subscription_charge', changeId: 'c1' });
    for (const other of [null, undefined, 'x', { raseed_change: 7 }]) expect(read(other)).toMatchObject({ changeId: null });
  });

  it('a type the app does not use, or a body that is not an event, is null', () => {
    for (const event_type of ['transaction.paid', 'transaction.updated', 'customer.created']) expect(parsePaddleEvent({ ...fixture('transaction-completed'), event_type })).toBeNull();
    for (const body of [null, 'x', [], {}]) expect(parsePaddleEvent(body)).toBeNull();
  });

  it('a payment it cannot read throws, naming fields and never values', () => {
    const bad = withData(fixture('transaction-completed'), { details: { totals: { tax: '12.5', total: 'secret-value' } } });
    let error: unknown;
    try {
      parsePaddleEvent(bad);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(PaddleEventUnreadableError);
    expect((error as Error).message).toContain('details.totals.total');
    expect((error as Error).message).not.toContain('secret-value');
  });

  it('an amount too large to be exact is refused', () => {
    expect(() => parsePaddleEvent(withData(fixture('transaction-completed'), { details: { totals: { tax: '0', total: '9007199254740993' } } }))).toThrow(PaddleEventUnreadableError);
  });
});
