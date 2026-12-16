import { createHmac } from 'node:crypto';
import request from 'supertest';
import { ERROR_CODES } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const KEY = Buffer.from('resend-webhook-e2e-signing-key-32b');
const SECRET = `whsec_${KEY.toString('base64')}`;
const VERSION = '2027-03-01';

/**
 * M17c (C4): `POST /webhooks/resend`. Svix-signed over the raw body; it sets a terms email's `deliveryStatus` and
 * `deliveryAt` by the provider's message id, found through the platform role and written in the company's context.
 * 404 while RESEND_WEBHOOK_SECRET is unset.
 */
describe('POST /webhooks/resend (M17c C4)', () => {
  let ctx: TestApp;
  const saved = process.env.RESEND_WEBHOOK_SECRET;
  const setSecret = (v: string | undefined) => {
    if (v === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = v;
    resetEnvCache();
  };
  const nowS = () => Math.floor(Date.now() / 1000);
  const sign = (id: string, ts: number, body: string, key: Buffer = KEY) => createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
  let n = 0;
  const post = (event: unknown, over: { ts?: number; key?: Buffer; raw?: string } = {}) => {
    const body = over.raw ?? JSON.stringify(event);
    const id = `msg_${(n += 1)}`;
    const ts = over.ts ?? nowS();
    return request(ctx.app.getHttpServer())
      .post('/webhooks/resend')
      .set('content-type', 'application/json')
      .set('svix-id', id)
      .set('svix-timestamp', String(ts))
      .set('svix-signature', `v1,${sign(id, ts, body, over.key)}`)
      .send(body);
  };
  const event = (type: string, emailId: string, createdAt: string) => ({ type, created_at: createdAt, data: { email_id: emailId, to: ['x@example.com'] } });

  async function seedSend(slug: string, providerMessageId: string) {
    const c = await ctx.owner.company.create({ data: { name: `Company ${slug}` } });
    const u = await ctx.owner.user.create({ data: { companyId: c.id, role: 'MANAGEMENT', name: slug, email: `${slug}@example.com`, passwordHash: 'x' } });
    return ctx.owner.termsEmailSend.create({ data: { companyId: c.id, userId: u.id, version: VERSION, locale: 'en', sendStatus: 'SENT', providerMessageId } });
  }
  const row = (id: string) => ctx.owner.termsEmailSend.findUniqueOrThrow({ where: { id }, select: { deliveryStatus: true, deliveryAt: true, sendStatus: true } });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    setSecret(saved);
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    setSecret(SECRET);
    await ctx.owner.termsVersion.create({
      data: { version: VERSION, publishedAt: new Date('2027-03-01T08:00:00Z'), effectiveAt: new Date('2027-03-31T08:00:00Z'), isMaterial: true, summaryEn: 's', summaryAr: 'م', bodyEn: 'b', bodyAr: 'ب', createdBy: 'test' },
    });
  });

  it('answers 404 while RESEND_WEBHOOK_SECRET is unset, even correctly signed', async () => {
    const send = await seedSend('dormant', 'm-dormant');
    setSecret(undefined);
    await post(event('email.delivered', 'm-dormant', '2027-03-01T08:00:05.000Z')).expect(404);
    expect(await row(send.id)).toMatchObject({ deliveryStatus: null, deliveryAt: null });
  });

  it('a delivered event sets the row of that message id only, from created_at', async () => {
    const send = await seedSend('one', 'm-one');
    const other = await seedSend('two', 'm-two');
    const res = await post(event('email.delivered', 'm-one', '2027-03-01T08:00:05.000Z')).expect(200);
    expect(res.body).toEqual({ received: true });
    expect(await row(send.id)).toEqual({ deliveryStatus: 'delivered', deliveryAt: new Date('2027-03-01T08:00:05.000Z'), sendStatus: 'SENT' });
    expect(await row(other.id)).toMatchObject({ deliveryStatus: null, deliveryAt: null });
  });

  it('out of order: a late sent or delivery_delayed never overwrites delivered; a bounce or complaint does; opened is ignored', async () => {
    const send = await seedSend('order', 'm-order');
    await post(event('email.delivered', 'm-order', '2027-03-01T08:00:05.000Z')).expect(200);
    await post(event('email.sent', 'm-order', '2027-03-01T08:00:01.000Z')).expect(200);
    await post(event('email.delivery_delayed', 'm-order', '2027-03-01T08:00:09.000Z')).expect(200);
    await post(event('email.opened', 'm-order', '2027-03-01T08:01:00.000Z')).expect(200);
    expect(await row(send.id)).toMatchObject({ deliveryStatus: 'delivered', deliveryAt: new Date('2027-03-01T08:00:05.000Z') });
    await post(event('email.complained', 'm-order', '2027-03-01T09:00:00.000Z')).expect(200);
    expect(await row(send.id)).toMatchObject({ deliveryStatus: 'complained', deliveryAt: new Date('2027-03-01T09:00:00.000Z') });
  });

  it('concurrent events (review I1): a sent that read the row before a complaint committed cannot overwrite it', async () => {
    const send = await seedSend('race', 'm-race');
    // Forced contention: hold the row's lock, let the `sent` event start and block on it, then commit a complaint under
    // that lock. The `sent` event's rank check must see the complaint (it ranks lower, so it is stale).
    let pending: Promise<request.Response> | null = null;
    await ctx.owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM terms_email_sends WHERE id = ${send.id}::uuid FOR UPDATE`;
        pending = post(event('email.sent', 'm-race', '2027-03-01T08:00:01.000Z')).expect(200).then((r) => r);
        const deadline = Date.now() + 10_000;
        for (;;) {
          const [w] = await ctx.owner.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if (Number(w!.n) > 0) break;
          if (Date.now() > deadline) throw new Error('the webhook never waited on the row lock');
          await new Promise((r) => setTimeout(r, 20));
        }
        await tx.$executeRaw`UPDATE terms_email_sends SET "deliveryStatus" = 'complained', "deliveryAt" = '2027-03-01T09:00:00Z' WHERE id = ${send.id}::uuid`;
      },
      { timeout: 20_000 },
    );
    await pending!;
    expect(await row(send.id)).toMatchObject({ deliveryStatus: 'complained', deliveryAt: new Date('2027-03-01T09:00:00.000Z') });
  });

  it('concurrent events: many at once leave the highest-ranked one', async () => {
    const send = await seedSend('many', 'm-many');
    const types = ['sent', 'delivery_delayed', 'delivered', 'bounced', 'complained', 'sent', 'delivered', 'delivery_delayed'];
    await Promise.all(types.map((t, i) => post(event(`email.${t}`, 'm-many', `2027-03-01T08:00:0${i}.000Z`)).expect(200)));
    expect(await row(send.id)).toMatchObject({ deliveryStatus: 'complained', deliveryAt: new Date('2027-03-01T08:00:04.000Z') });
  });

  it('an event about any other email (no terms row) is answered 200 and changes nothing', async () => {
    const send = await seedSend('unknown', 'm-known');
    await post(event('email.delivered', 'm-not-a-terms-email', '2027-03-01T08:00:05.000Z')).expect(200);
    await post({ type: 'domain.updated', data: { id: 'd' } }).expect(200);
    await post({}, { raw: 'not json' }).expect(200);
    expect(await row(send.id)).toMatchObject({ deliveryStatus: null });
  });

  it.each<[string, { ts?: number; key?: Buffer }]>([
    ['another key', { key: Buffer.from('not-the-endpoint-key') }],
    ['a timestamp ten minutes old', { ts: Math.floor(Date.now() / 1000) - 600 }],
  ])('refuses %s with 401 WEBHOOK_SIGNATURE_INVALID, writing nothing', async (_name, over) => {
    const send = await seedSend('bad', 'm-bad');
    const res = await post(event('email.delivered', 'm-bad', '2027-03-01T08:00:05.000Z'), over).expect(401);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.WEBHOOK_SIGNATURE_INVALID });
    expect(await row(send.id)).toMatchObject({ deliveryStatus: null });
  });

  it('a body changed after signing is refused (the signature is over the raw bytes)', async () => {
    await seedSend('raw', 'm-raw');
    const body = JSON.stringify(event('email.delivered', 'm-raw', '2027-03-01T08:00:05.000Z'));
    const ts = nowS();
    await request(ctx.app.getHttpServer())
      .post('/webhooks/resend')
      .set('content-type', 'application/json')
      .set('svix-id', 'msg_raw')
      .set('svix-timestamp', String(ts))
      .set('svix-signature', `v1,${sign('msg_raw', ts, body)}`)
      // The same JSON, re-serialised with a space: equal once parsed, different bytes.
      .send(body.replace('"type":', '"type": '))
      .expect(401);
  });
});
