import { createHmac } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import { tenantStorage, requireUserId, systemTenantContext, type TenantContext } from '../../tenancy/tenant-context';
import { FakePaymentProvider } from './fake.provider';

const SECRET = 's'.repeat(32);
const fake = () => new FakePaymentProvider(SECRET, 'http://web.test/');
const body = JSON.stringify({
  id: 'evt-1',
  reference: 'rsd_x_1',
  amountKes: 10_000,
  currency: 'KES',
  status: 'paid',
  method: 'MPESA',
  paidAt: '2027-03-01T08:00:00.000Z',
});
const sig = (raw: string) => createHmac('sha256', SECRET).update(raw).digest('hex');

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainException ? e.code : 'OTHER';
  }
  return undefined;
}

describe('FakePaymentProvider (D-052)', () => {
  it('CARD redirects to the fake checkout with the reference; MPESA is STK_SENT; the method is remembered', async () => {
    const p = fake();
    const base = { invoiceId: 'i', amountKes: 1, email: null, callbackUrl: 'x' };
    await expect(p.initiate({ ...base, reference: 'rsd_a_1', method: 'CARD' })).resolves.toEqual({
      kind: 'REDIRECT',
      url: 'http://web.test/billing/fake-checkout?ref=rsd_a_1',
    });
    await expect(p.initiate({ ...base, reference: 'rsd_a_2', method: 'MPESA' })).resolves.toEqual({ kind: 'STK_SENT' });
    expect(p.methodFor('rsd_a_2')).toBe('MPESA');
    expect(p.methodFor('unknown')).toBe('CARD');
  });

  it('parses a correctly signed body', () => {
    expect(fake().parseWebhook(Buffer.from(body), { 'x-fake-signature': sig(body) })).toEqual({
      eventId: 'evt-1',
      reference: 'rsd_x_1',
      amountKes: 10_000,
      currency: 'KES',
      paid: true,
      method: 'MPESA',
      paidAt: new Date('2027-03-01T08:00:00.000Z'),
    });
  });

  it.each([
    ['missing', undefined],
    ['not hex', 'zz'],
    ['short', 'abcd'],
    ['wrong', sig(`${body} `)],
  ])('a %s signature is WEBHOOK_SIGNATURE_INVALID', (_label, header) => {
    expect(codeOf(() => fake().parseWebhook(Buffer.from(body), { 'x-fake-signature': header }))).toBe(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID);
  });

  it('a signed body that is not JSON, or not the fake shape, is null (ignorable)', () => {
    for (const raw of ['not json', '{"type":"other"}']) {
      expect(fake().parseWebhook(Buffer.from(raw), { 'x-fake-signature': sig(raw) })).toBeNull();
    }
  });

  it('an amount past 2^53 is read, as on zod 3; a fraction is not (M25)', () => {
    const big = body.replace('"amountKes":10000', '"amountKes":9007199254740994');
    expect(fake().parseWebhook(Buffer.from(big), { 'x-fake-signature': sig(big) })?.amountKes).toBe(2 ** 53 + 2);
    const half = body.replace('"amountKes":10000', '"amountKes":1.5');
    expect(fake().parseWebhook(Buffer.from(half), { 'x-fake-signature': sig(half) })).toBeNull();
  });
});

describe('system tenant context (A8)', () => {
  it('has no user, role or home project; requireUserId throws INTERNAL in it and returns the id otherwise', () => {
    const system = systemTenantContext('c1', 'req-1');
    expect(system).toEqual({ companyId: 'c1', userId: null, role: null, homeProjectId: null, requestId: 'req-1' });
    const db = {} as TenantContext['db'];
    expect(codeOf(() => tenantStorage.run({ ...system, db }, requireUserId))).toBe(ERROR_CODES.INTERNAL);
    expect(tenantStorage.run({ ...system, userId: 'u1', db }, requireUserId)).toBe('u1');
  });
});

describe('FakePaymentProvider verify and list (M15, D-123)', () => {
  it('a reference is PENDING until a test sets an answer; the list is empty', async () => {
    const p = fake();
    expect(await p.verifyTransaction('rsd_x_1')).toEqual({ status: 'PENDING', reason: null });
    p.setVerifyAnswer('rsd_x_1', { status: 'FAILED', reason: 'Wrong PIN entered' });
    expect(await p.verifyTransaction('rsd_x_1')).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
    expect(await p.verifyTransaction('rsd_x_2')).toEqual({ status: 'PENDING', reason: null });
    expect(await p.listTransactions(new Date(0), new Date())).toEqual([]);
  });

  it('lists the paid webhooks it parsed, by paid date in [from, to]; an unpaid one is never listed (D-124)', async () => {
    const p = fake();
    p.parseWebhook(Buffer.from(body), { 'x-fake-signature': sig(body) });
    const unpaid = JSON.stringify({ ...JSON.parse(body), id: 'evt-2', reference: 'rsd_x_2', status: 'failed' });
    p.parseWebhook(Buffer.from(unpaid), { 'x-fake-signature': sig(unpaid) });
    const paidAt = new Date('2027-03-01T08:00:00.000Z');
    const listed = { reference: 'rsd_x_1', status: 'SUCCESS', amountKes: 10_000, currency: 'KES', paidAt, reason: null };
    expect(await p.listTransactions(paidAt, paidAt)).toEqual([listed]);
    expect(await p.listTransactions(new Date(paidAt.getTime() + 1), new Date(paidAt.getTime() + 60_000))).toEqual([]);
    expect(await p.listTransactions(new Date(0), new Date(paidAt.getTime() - 1))).toEqual([]);
  });
});
