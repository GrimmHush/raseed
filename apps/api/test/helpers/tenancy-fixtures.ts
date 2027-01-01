import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Role, type RoleValue } from '@raseed/shared';
import { TENANT_MODELS } from '../../src/tenancy/tenant-models';
import type { TestApp } from './app';
import { forgeAccess } from './tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-tenancy';

export interface TenantFixture {
  companyId: string;
  companyName: string;
  /** Every row the fixture made, keyed by fixture name (`movement`, `projectP2`, ...). */
  ids: Record<string, string>;
  tokens: {
    management: string;
    /** For the routes only a stores manager is admitted to: a request must reach the ownership check. */
    storesManager: string;
    /** A storekeeper whose home project is P1. */
    storekeeperP1: string;
    /** An accountant whose home project is P1 (Q2: scoped like a storekeeper). */
    accountantP1: string;
  };
}

/**
 * A company with projects P1 and P2 (and P3, only as the far end of P2's transfer, so the transfer is not
 * P1's business), where P1 holds a receipt and an issue (for the body-id probes' own bodies) and P2 holds one of
 * every resource a path parameter can name: a movement, a transfer, an
 * edit request, a stock count, an asset assignment, a plan line, a list entry, an import job and a storekeeper user; plus the
 * company-wide ones (category, item, asset, custom field, invoice). Built through the API where that is short,
 * else through `ctx.owner`. The company is on ENTERPRISE so three projects fit the plan.
 */
export async function buildTenantFixture(app: INestApplication, ctx: TestApp, slug: string): Promise<TenantFixture> {
  const http = () => request(app.getHttpServer());
  const companyName = `Company ${slug}`;
  const email = `${slug}@example.com`;
  const signup = await http()
    .post('/auth/signup')
    .send({ companyName, name: `Founder ${slug}`, email, password: PASSWORD, locale: 'en' })
    .expect(201);
  const companyId: string = signup.body.company.id;
  await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'ENTERPRISE' } });

  const project = async (name: string, storekeeperCanEnterPrices = false, extraSeats = 0) =>
    (await ctx.owner.project.create({ data: { companyId, name: `${name} ${slug}`, storekeeperCanEnterPrices, extraSeats } })).id;
  // P1 homes the founder, the stores manager, a storekeeper and an accountant, and the body-id probes add a user.
  const projectP1 = await project('P1', false, 3);
  // P2's storekeeper enters the priced receipt below, so P2 lets storekeepers enter prices (O3, D-106).
  const projectP2 = await project('P2', true);
  const projectP3 = await project('P3');
  await ctx.owner.user.update({ where: { id: signup.body.user.id }, data: { homeProjectId: projectP1 } }); // before login: the token carries it
  const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
  const management: string = login.body.accessToken;

  const user = async (role: RoleValue, homeProjectId: string, name: string) => {
    const row = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        name: `${name} ${slug}`,
        email: `${name.toLowerCase()}-${slug}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: DEVICE,
      },
    });
    return { id: row.id, token: forgeAccess(management, { sub: row.id, role, hpid: homeProjectId, sv: 1, did: DEVICE }) };
  };
  const storesManager = await user(Role.STORES_MANAGER, projectP1, 'Manager');
  const storekeeperP1 = await user(Role.STOREKEEPER, projectP1, 'KeeperOne');
  const storekeeperP2 = await user(Role.STOREKEEPER, projectP2, 'KeeperTwo');
  const accountantP1 = await user(Role.ACCOUNTANT, projectP1, 'AccountantOne');

  const as = (token: string) => ({
    post: (path: string, body: object) => http().post(path).set('Authorization', `Bearer ${token}`).send(body),
    put: (path: string, body: object) => http().put(path).set('Authorization', `Bearer ${token}`).send(body),
  });
  const sm = as(storesManager.token);
  const created = async (res: Promise<request.Response>) => {
    const r = await res;
    if (r.status !== 201 && r.status !== 200) throw new Error(`fixture call failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();

  const category = (await created(sm.post('/catalog/categories', { nameEn: `Cement ${slug}` }))).id as string;
  const item = (await created(sm.post('/catalog/items', { code: 'CEM-01', nameEn: `Cement ${slug}`, categoryId: category, unit: 'bag' })))
    .id as string;
  const receipt = await created(
    as(storekeeperP2.token).post('/movements/receipt', { projectId: projectP2, itemId: item, qty: '100', unitPrice: '800', occurredAt: anHourAgo }),
  );
  const movement = (receipt.id ?? receipt.movement?.id) as string;
  // P1's own rows, for the body-id probes' own-tenant bodies: two receipts (unpriced: P1 forbids storekeeper prices;
  // one pending edit request per movement) and an issue a return can name.
  const receiptP1 = await created(
    as(storekeeperP1.token).post('/movements/receipt', { projectId: projectP1, itemId: item, qty: '100', occurredAt: anHourAgo }),
  );
  const movementP1 = (receiptP1.id ?? receiptP1.movement?.id) as string;
  const issueP1Body = await created(
    as(storekeeperP1.token).post('/movements/issue', { projectId: projectP1, itemId: item, qty: '10', occurredAt: anHourAgo }),
  );
  const issueP1 = (issueP1Body.id ?? issueP1Body.movement?.id) as string;
  const receiptP1b = await created(
    as(storekeeperP1.token).post('/movements/receipt', { projectId: projectP1, itemId: item, qty: '5', occurredAt: anHourAgo }),
  );
  const movementP1b = (receiptP1b.id ?? receiptP1b.movement?.id) as string;
  // Two returns against that issue: correction targets whose replacement names a source (one direct, one requested).
  const returnP1 = async () => {
    const body = await created(
      as(storekeeperP1.token).post('/movements/return-from-site', {
        projectId: projectP1,
        itemId: item,
        qty: '1',
        occurredAt: anHourAgo,
        returnReason: 'EXCESS',
        sourceMovementId: issueP1,
      }),
    );
    return (body.id ?? body.movement?.id) as string;
  };
  const returnP1a = await returnP1();
  const returnP1b = await returnP1();
  const transferBody = await created(
    sm.post('/transfers', { fromProjectId: projectP2, toProjectId: projectP3, occurredAt: anHourAgo, lines: [{ itemId: item, qty: '5' }] }),
  );
  const transfer = transferBody.id as string;
  const transferLine = transferBody.lines[0].id as string;
  // One addressed to P1, so P1's storekeeper has a transfer of its own to receive (the body-id probes).
  const toP1Body = await created(
    sm.post('/transfers', { fromProjectId: projectP2, toProjectId: projectP1, occurredAt: anHourAgo, lines: [{ itemId: item, qty: '5' }] }),
  );
  const transferToP1 = toP1Body.id as string;
  const transferToP1Line = toP1Body.lines[0].id as string;
  const editRequest = (await created(as(storekeeperP2.token).post('/edit-requests', { kind: 'VOID', movementId: movement, reason: 'Entered twice' })))
    .id as string;
  const asset = (await created(sm.post('/assets', { name: `Scaffold ${slug}`, unitPrice: '1500', totalQty: 10 }))).id as string;
  const assetAssignment = (await created(sm.post(`/assets/${asset}/assign`, { qty: 2, projectId: projectP2, issuedAt: anHourAgo }))).id as string;
  const planLine = (await created(sm.post('/plans', { projectId: projectP2, itemId: item, plannedQty: '500' }))).id as string;
  const listEntry = (await created(sm.post(`/projects/${projectP2}/lists`, { kind: 'BLOCK', value: `Block ${slug}` }))).id as string;
  await created(sm.put(`/items/${item}/project-settings`, { projectId: projectP2, minQty: '200' }));
  const customField = (
    await created(as(management).post('/custom-fields', { entity: 'ITEM', key: 'size_mm', labelEn: `Size ${slug}`, type: 'TEXT' }))
  ).id as string;
  const importJob = (
    await ctx.owner.importJob.create({
      data: {
        companyId,
        kind: 'OPENING_BALANCES',
        projectId: projectP2,
        status: 'VALIDATED',
        fileName: `opening-${slug}.xlsx`,
        fileSha256: '0'.repeat(64),
        rowsSha256: '0'.repeat(64),
        date1904: false,
        rowCount: 0,
        rows: [],
        issues: [],
        createdById: storesManager.id,
      },
    })
  ).id;
  // M38 (D-243): an open count of P2, its one line counted by the stores manager.
  const countBody = await created(sm.post('/stock-counts', { projectId: projectP2 }));
  const stockCount = countBody.id as string;
  const stockCountLine = countBody.lines[0].id as string;
  await ctx.owner.stockCountLine.update({ where: { id: stockCountLine }, data: { countedQty: '90', countedAt: new Date(), countedById: storesManager.id, version: 1 } });
  const invoice = (
    await ctx.owner.invoice.create({
      data: { companyId, number: 9001, kind: 'EXTRA_SEAT', status: 'OPEN', amountKes: 1000, effect: {}, description: `Fixture invoice ${slug}` },
    })
  ).id;

  return {
    companyId,
    companyName,
    ids: {
      company: companyId,
      founder: signup.body.user.id as string,
      projectP1,
      projectP2,
      projectP3,
      storesManagerUser: storesManager.id,
      storekeeperP1User: storekeeperP1.id,
      accountantP1User: accountantP1.id,
      movementP1,
      movementP1b,
      issueP1,
      returnP1a,
      returnP1b,
      user: storekeeperP2.id,
      category,
      item,
      movement,
      transfer,
      transferLine,
      transferToP1,
      transferToP1Line,
      editRequest,
      asset,
      assetAssignment,
      planLine,
      listEntry,
      customField,
      importJob,
      stockCount,
      stockCountLine,
      invoice,
    },
    tokens: { management, storesManager: storesManager.token, storekeeperP1: storekeeperP1.token, accountantP1: accountantP1.token },
  };
}

/**
 * One hash per tenant table over the company's rows, read through the admin client (outside RLS): any write
 * to the company changes it. Tables without an `id` column order by the whole row's text.
 */
export async function snapshotTenant(ctx: TestApp, companyId: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [model, column] of Object.entries(TENANT_MODELS)) {
    const meta = Prisma.dmmf.datamodel.models.find((m) => m.name === model);
    if (!meta) throw new Error(`TENANT_MODELS names an unknown model: ${model}`);
    const table = meta.dbName ?? model;
    const order = meta.fields.some((f) => f.name === 'id') ? 't.id' : 't::text';
    const rows = await ctx.owner.$queryRawUnsafe<{ hash: string | null; n: bigint }[]>(
      `SELECT md5(string_agg(t::text, ',' ORDER BY ${order})) AS hash, count(*) AS n FROM "${table}" t WHERE t."${column}" = $1::uuid`,
      companyId,
    );
    out[table] = `${rows[0]!.n}:${rows[0]!.hash ?? ''}`;
  }
  return out;
}
