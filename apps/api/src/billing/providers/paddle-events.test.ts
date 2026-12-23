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
        { productId: 'pro_01maf6d7txg6xfrxp2dkva02xw', quantity: 1 },
        { productId: 'pro_01maf6day876fxzgdgg4mpbxdt', quantity: 2 },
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
