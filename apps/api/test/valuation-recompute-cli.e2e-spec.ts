import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { resetEnvCache } from '../src/config/env';
import { WHOLE_LEDGER, ZERO_STATE, replayFrom } from '../src/valuation/replay';
import { toEngine } from '../src/valuation/valuation.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { buildTenantFixture } from './helpers/tenancy-fixtures';

/**
 * M16 Task 12 (audit-17 B2): valuation:recompute. The CLI is spawned as the operator runs it (tsx, the test database's
 * URLs). `ctx.owner` (the superuser) corrupts and checks, outside RLS.
 */
describe('valuation:recompute CLI (M16 Task 12)', () => {
  let ctx: TestApp;
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/valuation-recompute.ts', ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(() => resetDb(ctx));

  const balances = (companyId: string) =>
    ctx.owner.itemBalance.findMany({ where: { companyId }, orderBy: [{ projectId: 'asc' }, { itemId: 'asc' }], select: { projectId: true, itemId: true, qty: true, avgCost: true, value: true } });

  it('a dry run reports the drift and writes nothing; --execute restores the replay; a second run reports 0; another company is untouched', async () => {
    const a = await buildTenantFixture(ctx.app, ctx, 'vr-a');
    const b = await buildTenantFixture(ctx.app, ctx, 'vr-b');
    const healthyA = await balances(a.companyId);
    const healthyB = await balances(b.companyId);
    expect(healthyA.length).toBeGreaterThanOrEqual(2);
    const p2 = healthyA[0]!;

    // Corrupt a ledger in each company, and delete another row of A (a ledger with movements and no balance row).
    const victim = healthyA[1]!;
    await ctx.owner.itemBalance.update({ where: { projectId_itemId: { projectId: p2.projectId, itemId: p2.itemId } }, data: { qty: '7', value: '1.00', avgCost: '0.1429' } });
    await ctx.owner.itemBalance.delete({ where: { projectId_itemId: { projectId: victim.projectId, itemId: victim.itemId } } });
    await ctx.owner.itemBalance.updateMany({ where: { companyId: b.companyId }, data: { qty: '999' } });
    // M19 (T5 fix round 1, D-181): one movement's stored cost pair in a drifted ledger of A, so --execute rewrites at
    // least one movement and the row's changedMovements is pinned above 0 on the real database. A receipt's stored cost
    // is an output of the replay, never its input, so the drift figures below are unchanged.
    const decoy = await ctx.owner.movement.findFirst({
      where: { companyId: a.companyId, voided: false, type: 'RECEIPT', OR: [p2, victim].map((l) => ({ projectId: l.projectId, itemId: l.itemId })) },
      select: { id: true },
    });
    expect(decoy).not.toBeNull();
    await ctx.owner.movement.update({ where: { id: decoy!.id }, data: { unitCost: '0.5', totalValue: '0.5' } });
    const corruptA = await balances(a.companyId);
    const corruptB = await balances(b.companyId);

    const dry = runCli(['--company', a.companyId]);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain(`drift item ${p2.itemId} project ${p2.projectId}`);
    expect(dry.stdout).toContain('stored   qty 7  value 1  avg 0.1429');
    expect(dry.stdout).toContain(`replayed qty ${p2.qty}  value ${p2.value}  avg ${p2.avgCost}`);
    expect(dry.stdout).toContain('stored   qty none');
    expect(dry.stdout).toContain('2 ledger(s) drifted. DRY RUN: nothing was changed.');
    expect(await balances(a.companyId)).toEqual(corruptA);
    const recomputed = () => ctx.owner.platformAuditLog.findMany({ where: { action: 'VALUATION_RECOMPUTED' }, orderBy: { at: 'asc' }, select: { platformAdminId: true, companyId: true, details: true } });
    expect(await recomputed()).toEqual([]); // M19 (D-181): the dry run writes no row
    // Each movement's stored cost pair, to count what --execute changed (the row's changedMovements).
    const costs = async () =>
      new Map((await ctx.owner.movement.findMany({ where: { companyId: a.companyId }, select: { id: true, unitCost: true, totalValue: true } })).map((m) => [m.id, `${String(m.unitCost)}|${String(m.totalValue)}`]));
    const costsBefore = await costs();

    const run = runCli(['--company', a.companyId, '--execute']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('recomputed 2 ledger(s) of 2 drifted');
    // M19 (T5, D-181): --execute is in the platform trail, with the drifted ledgers rewritten and the movements whose cost changed.
    const changedMovements = [...(await costs())].filter(([id, pair]) => costsBefore.get(id) !== pair).length;
    expect(changedMovements).toBeGreaterThanOrEqual(1); // the decoy, at least
    expect(await recomputed()).toEqual([
      { platformAdminId: null, companyId: a.companyId, details: { via: 'cli', companyId: a.companyId, itemId: null, ledgers: 2, changedMovements, stopped: false } },
    ]);
    expect(await balances(a.companyId)).toEqual(healthyA);
    expect(await balances(b.companyId)).toEqual(corruptB);

    const again = runCli(['--company', a.companyId, '--execute']);
    expect(again.status).toBe(0);
    expect(again.stdout).toContain('recomputed 0 ledger(s) of 0 drifted');
    const dryAgain = runCli(['--company', a.companyId]);
    expect(dryAgain.stdout).toContain('0 ledger(s) drifted');

    // --item narrows the run to that item; B still holds its corruption until its own run.
    const scoped = runCli(['--company', b.companyId, '--item', healthyB[0]!.itemId, '--execute']);
    expect(scoped.status).toBe(0);
    expect(await balances(b.companyId)).toEqual(healthyB);
  });

  it('refuses an unknown company, an unknown item and malformed arguments', async () => {
    const a = await buildTenantFixture(ctx.app, ctx, 'vr-c');
    const other = await buildTenantFixture(ctx.app, ctx, 'vr-d');
    const otherItem = (await ctx.owner.itemBalance.findFirst({ where: { companyId: other.companyId }, select: { itemId: true } }))!.itemId;
    const none = '00000000-0000-4000-8000-000000000000';
    expect(runCli(['--company', none])).toMatchObject({ status: 1, stderr: expect.stringContaining('no company') });
    expect(runCli(['--company', a.companyId, '--item', none])).toMatchObject({ status: 1, stderr: expect.stringContaining('no item') });
    // Another real tenant's item id under company A is refused too: RLS scopes the lookup, not just absence.
    expect(runCli(['--company', a.companyId, '--item', otherItem])).toMatchObject({ status: 1, stderr: expect.stringContaining('no item') });
    expect(runCli(['--company', 'x'])).toMatchObject({ status: 1, stderr: expect.stringContaining('uuid') });
    expect(runCli([])).toMatchObject({ status: 1, stderr: expect.stringContaining('usage:') });
  });
});

/**
 * M24 final review I1 (D-195): an out-of-band write to `movements` that leaves the final balance unchanged leaves the
 * stored checkpoints stale but trusted, and the next save would resume from them. The CLI counts such a ledger as
 * drifted and `--execute` rewrites it by the full path. The app and the spawned CLI both run at K = 2
 * (`LEDGER_CHECKPOINT_EVERY`, which the CLI now reads), so the fixture's ledgers store checkpoints.
 */
describe('valuation:recompute CLI: stale checkpoints under an unchanged balance (M24 final review I1)', () => {
  let ctx: TestApp;
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/valuation-recompute.ts', ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });
  const savedCheckpointEvery = process.env.LEDGER_CHECKPOINT_EVERY;
  const K = 2;

  beforeAll(async () => {
    process.env.LEDGER_CHECKPOINT_EVERY = String(K);
    resetEnvCache();
    ctx = await createTestApp();
    await resetDb(ctx);
  });
  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      if (savedCheckpointEvery === undefined) delete process.env.LEDGER_CHECKPOINT_EVERY;
      else process.env.LEDGER_CHECKPOINT_EVERY = savedCheckpointEvery;
      resetEnvCache();
    }
  });

  const storedCheckpoints = async (projectId: string, itemId: string) =>
    (
      await ctx.owner.ledgerCheckpoint.findMany({
        where: { projectId, itemId },
        orderBy: [{ occurredAt: 'asc' }, { movementCreatedAt: 'asc' }, { movementId: 'asc' }],
      })
    ).map((c) => `${c.movementId} ${c.rowsFolded} ${c.qty.toFixed(3)} ${c.avgCost} ${c.pricePendingCount}`);
  const wholeReplayCheckpoints = async (projectId: string, itemId: string) => {
    const ledger = await ctx.owner.movement.findMany({ where: { projectId, itemId }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    return replayFrom(ZERO_STATE, toEngine(ledger), { ...WHOLE_LEDGER, checkpointEvery: K }).checkpoints.map(
      (c) => `${c.id} ${c.state.rowsFolded} ${c.state.qty.toFixed(3)} ${c.state.avgCost.toFixed()} ${c.state.pricePendingCount}`,
    );
  };

  it('a dry run reports the ledger with a checkpoints line and writes nothing; --execute replaces the checkpoints; a second run reports 0', async () => {
    const f = await buildTenantFixture(ctx.app, ctx, 'vr-cp');
    const projectId = f.ids.projectP1!;
    const itemId = f.ids.item!;
    const movementP1b = f.ids.movementP1b!;
    // P1's ledger: receipt 100, issue 10, receipt 5, two returns of 1, all an hour ago, so in entry order. At K = 2 it
    // stores checkpoints after the 2nd and 4th rows, under a stamped balance.
    const before = await storedCheckpoints(projectId, itemId);
    expect(before.length).toBeGreaterThanOrEqual(1);
    expect(before).toEqual(await wholeReplayCheckpoints(projectId, itemId));
    const balance = () => ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId, itemId } } });
    const stamped = await balance();
    expect(stamped.checkpointStamp?.getTime()).toBe(stamped.updatedAt.getTime());

    // Out of band: the receipt of 5 moved a minute earlier, ahead of the receipt of 100. The final balance is the same
    // (every row is still there); the running quantity after the issue is not, so the stored checkpoints are stale.
    await ctx.owner.$executeRaw`UPDATE movements SET "occurredAt" = "occurredAt" - interval '1 minute' WHERE id = ${movementP1b}::uuid`;
    expect(await storedCheckpoints(projectId, itemId)).not.toEqual(await wholeReplayCheckpoints(projectId, itemId));

    const dry = runCli(['--company', f.companyId]);
    expect(dry.status).toBe(0);
    expect(dry.stdout).toContain(`drift item ${itemId} project ${projectId}`);
    expect(dry.stdout).toMatch(/ {2}checkpoints \d+ mismatch\(es\) with a whole replay/);
    expect(dry.stdout).toContain('1 ledger(s) drifted. DRY RUN: nothing was changed.');
    expect(await storedCheckpoints(projectId, itemId)).toEqual(before);

    const run = runCli(['--company', f.companyId, '--execute']);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('recomputed 1 ledger(s) of 1 drifted');
    expect(await storedCheckpoints(projectId, itemId)).toEqual(await wholeReplayCheckpoints(projectId, itemId));
    const repaired = await balance();
    expect(repaired.checkpointStamp?.getTime()).toBe(repaired.updatedAt.getTime());
    expect(repaired.qty.toFixed(3)).toBe(stamped.qty.toFixed(3));

    const again = runCli(['--company', f.companyId]);
    expect(again.stdout).toContain('0 ledger(s) drifted');
  });
});
