import request from 'supertest';
import { billingQuoteSchema, DAY_MS, ERROR_CODES, invoiceSchema, Role } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-extra-seats';
const T0 = new Date('2027-03-01T08:00:00.000Z');

/** D-233: a project's extra seats are set on Billing. Free in the trial, lowered in every status while the seats are not in use. */
describe('billing: setting extra seats (D-233)', () => {
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let token: string;
  let trialEndsAt: Date;

  const http = () => request(ctx.app.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  const set = (extraSeats: number, id = projectId) => auth(http().put('/billing/extra-seats')).send({ projectId: id, extraSeats });
  const project = () => ctx.owner.project.findUniqueOrThrow({ where: { id: projectId } });
  const audits = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'PROJECT_UPDATED' }, orderBy: { at: 'asc' } });
  const renewal = async () => billingQuoteSchema.parse((await auth(http().get('/billing/quote?kind=SUBSCRIPTION&planId=BASIC&interval=MONTHLY')).expect(200)).body).amountKes;
  const checkout = async () => invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
  /** Fills the project up to `n` active storekeepers and answers their ids. */
  const seat = async (n: number) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const user = await ctx.owner.user.create({
        data: { companyId, homeProjectId: projectId, role: Role.STOREKEEPER, name: `Seat ${i}`, email: `seat-${i}@extra-seats.test`, passwordHash: 'x' },
      });
      ids.push(user.id);
    }
    return ids;
  };

  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    ctx.clock.set(T0);
    const email = 'founder@extra-seats.test';
    const signup = await http().post('/auth/signup').send({ companyName: 'Extra Seats Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    token = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200)).body.accessToken;
    trialEndsAt = (await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).trialEndsAt!;
    // The founder has no home project here, so the seats used are exactly the storekeepers `seat` adds.
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Palm Tower' } })).id;
  });

  it('TRIALING: more is free and audited, priced at the first checkout; a change voids the open quote and leaves the version alone', async () => {
    const plain = await renewal();
    const { version } = await project();
    expect((await set(2).expect(200)).body).toEqual({ projectId, extraSeats: 2 });
    expect(await project()).toMatchObject({ extraSeats: 2, version });
    expect((await audits()).map((a) => [a.before, a.after])).toEqual([[{ extraSeats: 0 }, { extraSeats: 2 }]]);
    const open = await checkout();
    expect(open.amountKes).toBeGreaterThan(plain);

    await set(2).expect(200); // no change: nothing voided, nothing audited
    expect((await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).status).toBe('OPEN');
    await set(0).expect(200);
    expect((await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).status).toBe('VOID');
    expect(await renewal()).toBe(plain);
    expect(await audits()).toHaveLength(2);
  });

  it('fewer than the people in the project is EXTRA_SEATS_IN_USE, until one is deactivated', async () => {
    await set(1).expect(200);
    const [first] = await seat(4);
    const refused = await set(0).expect(409);
    expect([refused.body.code, refused.body.details]).toEqual([ERROR_CODES.EXTRA_SEATS_IN_USE, { projectId, used: 4, total: 3 }]);
    await auth(http().post(`/users/${first}/deactivate`)).send({}).expect(201);
    await set(0).expect(200);
  });

  it('ACTIVE: more is bought, fewer applies', async () => {
    await ctx.owner.project.update({ where: { id: projectId }, data: { extraSeats: 2 } });
    await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', planId: 'BASIC', periodEndsAt: new Date(T0.getTime() + 15 * DAY_MS), trialEndsAt: null } });
    expect((await set(3).expect(409)).body).toMatchObject({ code: ERROR_CODES.EXTRA_SEATS_PAYMENT_REQUIRED, details: { projectId, status: 'ACTIVE' } });
    await set(1).expect(200);
    expect((await project()).extraSeats).toBe(1);
  });

  it.each(['READ_ONLY', 'CANCELLED'] as const)('%s: people can be deactivated and their seats removed, to subscribe for less; nothing can be added', async (status) => {
    await set(1).expect(200);
    const [first] = await seat(4);
    ctx.clock.set(new Date(trialEndsAt.getTime() + DAY_MS));
    if (status === 'CANCELLED') await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
    const dearer = await renewal();

    const raise = await set(2).expect(403);
    expect([raise.body.code, raise.body.details]).toEqual([ERROR_CODES.SUBSCRIPTION_READ_ONLY, { status }]);
    expect((await set(0).expect(409)).body.code).toBe(ERROR_CODES.EXTRA_SEATS_IN_USE);
    await auth(http().post(`/users/${first}/deactivate`)).send({}).expect(201);
    // Coming back takes a seat again, so it stays refused.
    expect((await auth(http().post(`/users/${first}/reactivate`)).send({}).expect(403)).body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
    await set(0).expect(200);
    expect(await renewal()).toBeLessThan(dearer);
  });

  it('refuses an archived project, an unknown one and a bad count', async () => {
    await set(501).expect(422);
    await set(-1).expect(422);
    await set(1, '00000000-0000-4000-8000-000000000000').expect(404);
    await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
    expect((await set(1).expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
  });
});
