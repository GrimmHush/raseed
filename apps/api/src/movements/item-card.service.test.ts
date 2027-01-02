import { Prisma } from '@prisma/client';
import { MovementDirection, MovementType, Role, dec, type ItemCardQuery } from '@raseed/shared';
import type { ItemsService } from '../catalog/items.service';
import type { CustomFieldsService } from '../custom-fields/custom-fields.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { compareMovements, type MovementOrderKey } from '../valuation/movement-order';
import { WHOLE_LEDGER, ZERO_STATE, replay, replayFrom, type StateAt } from '../valuation/replay';
import {
  toEngine,
  type LedgerBound,
  type LedgerKey,
  type LedgerRow,
  type LedgerSegment,
  type SegmentRequest,
  type ValuationService,
} from '../valuation/valuation.service';
import { ZERO_BALANCE, combineBalances, type Balance } from './stock-figures';
import { ItemCardService } from './item-card.service';

const COMPANY = '00000000-0000-4000-8000-000000000000';
const USER = '44444444-4444-4444-8444-444444444444';
const ITEM = '22222222-2222-4222-8222-222222222222';
const PROJECTS = ['11111111-1111-4111-8111-111111111111', '55555555-5555-4555-8555-555555555555'];
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

/** A small deterministic generator, so every ledger below is the same on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Row = LedgerRow & { projectId: string };

/**
 * One project's ledger: receipts (some price pending), issues, returns naming an earlier issue, VOIDs of earlier rows
 * (the target's flag set or not), and a VOID that is itself voided. Dates fall on ten days with ties, and `createdAt`
 * is entry order, so a row entered late can sort early (back-dated).
 */
function ledger(projectId: string, rand: () => number, size: number, counter: { n: number }): Row[] {
  const rows: Row[] = [];
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  for (let i = 0; i < size; i++) {
    counter.n += 1;
    const id = `${counter.n.toString(16).padStart(8, '0')}-0000-4000-8000-${Math.floor(rand() * 0xffffffff).toString(16).padStart(12, '0')}`;
    const createdAt = new Date(T0 + 20 * DAY + counter.n * 1000);
    let occurredAt = new Date(T0 + Math.floor(rand() * 10) * DAY + Math.floor(rand() * 3) * 3_600_000);
    const base = { id, projectId, createdAt, unitCost: null, totalValue: null, sourceUnitCost: null, sourceMovementId: null, voidsMovementId: null, voided: false };
    const roll = rand();
    const issues = rows.filter((r) => r.type === MovementType.ISSUE);
    const live = rows.filter((r) => !r.voided && r.type !== MovementType.VOID);
    if (roll < 0.4 || rows.length === 0) {
      const pending = rand() < 0.2;
      rows.push({
        ...base,
        occurredAt,
        type: MovementType.RECEIPT,
        direction: MovementDirection.IN,
        qty: new Prisma.Decimal(String(1 + Math.floor(rand() * 40))),
        unitPrice: pending ? null : new Prisma.Decimal(String(10 + Math.floor(rand() * 90))),
        pricePending: pending,
      });
    } else if (roll < 0.7) {
      rows.push({ ...base, occurredAt, type: MovementType.ISSUE, direction: MovementDirection.OUT, qty: new Prisma.Decimal(String(1 + Math.floor(rand() * 15))), unitPrice: null, pricePending: false });
    } else if (roll < 0.82 && issues.length > 0) {
      const issue = pick(issues);
      if (occurredAt < issue.occurredAt) occurredAt = issue.occurredAt;
      rows.push({ ...base, occurredAt, type: MovementType.RETURN_FROM_SITE, direction: MovementDirection.IN, qty: new Prisma.Decimal('1'), unitPrice: null, pricePending: false, sourceMovementId: issue.id });
    } else if (live.length > 0) {
      const target = pick(live);
      if (occurredAt < target.occurredAt) occurredAt = target.occurredAt;
      // Mostly the flag is set with the VOID, as the write path does; sometimes not (the union rule).
      if (rand() < 0.75) target.voided = true;
      const direction = target.direction === MovementDirection.IN ? MovementDirection.OUT : MovementDirection.IN;
      const undone = rand() < 0.15;
      rows.push({ ...base, occurredAt, type: MovementType.VOID, direction, qty: target.qty, unitPrice: null, pricePending: false, voidsMovementId: target.id, voided: undone });
      if (undone) target.voided = false;
    } else {
      rows.push({ ...base, occurredAt, type: MovementType.ISSUE, direction: MovementDirection.OUT, qty: new Prisma.Decimal('2'), unitPrice: null, pricePending: false });
    }
  }
  return rows.sort(compareMovements);
}

/** "position < bound", as `readSegments`' `before()` writes it in SQL. */
function before(bound: LedgerBound, at: MovementOrderKey): boolean {
  switch (bound.kind) {
    case 'START':
      return false;
    case 'END':
      return true;
    case 'BEFORE_DATE':
      return at.occurredAt < bound.date;
    case 'BEFORE_ROW':
      return compareMovements(at, bound.key) < 0;
    case 'AFTER_ROW':
      return compareMovements(at, bound.key) <= 0;
  }
}

/** The statement `readSegments` runs, in memory: what the card's logic is tested against (the SQL is proven by e2e). */
function fakeReadSegments(ledgers: Map<string, Row[]>, checkpoints: Map<string, StateAt[]>, trusted: Map<string, boolean>) {
  return (key: LedgerKey, requests: readonly SegmentRequest[]): LedgerSegment[] => {
    const rows = ledgers.get(key.projectId) ?? [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return requests.map((request) => {
      const stored = trusted.get(key.projectId) ? (checkpoints.get(key.projectId) ?? []) : [];
      const cp =
        stored.filter((c) => before(request.stateAt, c) && before(request.checkpointBefore ?? { kind: 'END' }, c)).at(-1) ?? null;
      const afterCp = rows.filter((r) => cp === null || compareMovements(r, cp) > 0);
      const tail = afterCp.filter((r) => before(request.stateAt, r) && before(request.until, r));
      const rest = afterCp.filter((r) => !before(request.stateAt, r) && before(request.until, r)).slice(0, request.rowsAfter ?? undefined);
      const seg = [...tail, ...rest].map(({ projectId: _p, ...r }) => ({
        ...r,
        reversed: rows.some((v) => v.type === MovementType.VOID && !v.voided && v.voidsMovementId === r.id),
        voidOfLedgerRow: r.type === MovementType.VOID && r.voidsMovementId !== null && byId.has(r.voidsMovementId),
      }));
      const sources = cp
        ? seg
            .filter((r) => r.type === MovementType.RETURN_FROM_SITE && !r.voided && r.sourceMovementId !== null)
            .map((r) => byId.get(r.sourceMovementId!)!)
            .filter((s) => compareMovements(s, cp) <= 0)
            .sort(compareMovements)
        : [];
      const source = sources[0];
      return {
        from: cp && { id: cp.id, occurredAt: cp.occurredAt, createdAt: cp.createdAt, state: cp.state },
        rows: seg,
        tailLength: tail.length,
        returnSourceBefore: source ? { id: source.id, occurredAt: source.occurredAt, createdAt: source.createdAt } : null,
      };
    });
  };
}

/** The card as it was computed before M24 Task 6: every project's whole ledger replayed, then walked. The oracle. */
function oracle(ledgers: Map<string, Row[]>, projectIds: string[], query: { from?: Date; to?: Date; cursor?: MovementOrderKey; limit: number }) {
  const valued = new Map<string, ReturnType<typeof replay>['movements'][number]>();
  const negative = new Set<string>();
  const walk: Row[] = [];
  for (const p of projectIds) {
    const rows = ledgers.get(p) ?? [];
    const result = replay(toEngine(rows));
    for (const m of result.movements) valued.set(m.id, m);
    for (const id of result.negativeAt) negative.add(id);
    walk.push(...rows);
  }
  walk.sort(compareMovements);
  const voidTargets = new Set(walk.filter((r) => !r.voided && r.type === MovementType.VOID && r.voidsMovementId !== null).map((r) => r.voidsMovementId!));
  const perProject = new Map<string, Balance>();
  const running = new Map<string, Balance>();
  let state: Balance = ZERO_BALANCE;
  let opening: Balance = ZERO_BALANCE;
  let pricePendingCount = 0;
  const inWindow: Row[] = [];
  for (const row of walk) {
    if (query.to && row.occurredAt > query.to) break;
    const v = valued.get(row.id);
    if (v) {
      if (row.pricePending) pricePendingCount += 1;
      perProject.set(row.projectId, { qty: v.balanceQty, avgCost: v.balanceAvgCost, value: v.balanceValue });
      state = combineBalances([...perProject.values()]);
      running.set(row.id, state);
    }
    if (query.from && row.occurredAt < query.from) opening = state;
    else inWindow.push(row);
  }
  const remaining = query.cursor ? inWindow.filter((r) => compareMovements(r, query.cursor!) > 0) : inWindow;
  const page = remaining.slice(0, query.limit);
  return {
    rows: page.map((row) => {
      const v = valued.get(row.id);
      return line(row.id, running.get(row.id) ?? null, row.voided || voidTargets.has(row.id), v !== undefined, negative.has(row.id), v?.unitCost.toString() ?? null);
    }),
    opening: fig(opening),
    balance: fig(state),
    pricePendingCount,
    more: remaining.length > page.length,
  };
}

const fig = (b: { qty: { toString(): string }; avgCost: { toString(): string }; value: { toString(): string } }) =>
  `${b.qty.toString()}/${b.avgCost.toString()}/${b.value.toString()}`;
const line = (id: string, balance: Balance | { qty: string; avgCost: string; value: string } | null, voided: boolean, inBalance: boolean, negative: boolean, unitCost: string | null) =>
  `${id} ${balance ? fig(balance) : '-'} voided=${voided} in=${inBalance} neg=${negative} cost=${unitCost}`;

interface Fixture {
  ledgers: Map<string, Row[]>;
  service: ItemCardService;
  readSegments: jest.Mock;
  run: <T>(fn: () => Promise<T>) => Promise<T>;
}

function fixture(ledgers: Map<string, Row[]>, every: number, trusted: Map<string, boolean>, scope: string | null): Fixture {
  const checkpoints = new Map(
    [...ledgers].map(([p, rows]) => [p, replayFrom(ZERO_STATE, toEngine(rows), { ...WHOLE_LEDGER, checkpointEvery: every }).checkpoints]),
  );
  const all = new Map([...ledgers.values()].flat().map((r) => [r.id, r]));
  const readSegments = jest.fn(fakeReadSegments(ledgers, checkpoints, trusted));
  const db = {
    movement: {
      findMany: jest.fn(async (args: { distinct?: string[]; where: { id?: { in: string[] } } }) => {
        if (args.distinct) return [...ledgers.keys()].filter((p) => ledgers.get(p)!.length > 0).map((projectId) => ({ projectId }));
        return args.where.id!.in.map((id) => {
          const r = all.get(id)!;
          return {
            ...r,
            editWindowFrom: null,
            docNo: null,
            supplier: null,
            expiryDate: null,
            block: null,
            floor: null,
            apartment: null,
            element: null,
            supervisor: null,
            customFields: null,
            createdById: USER,
            transferLineId: null,
            transferLine: null,
            voidedBy: [],
            replacedBy: [],
          };
        });
      }),
    },
    company: { findFirstOrThrow: jest.fn(async () => ({ timezone: 'UTC' })) },
    project: { findMany: jest.fn(async () => []) },
    editRequest: { findMany: jest.fn(async () => []) },
  };
  const service = new ItemCardService(
    { db } as unknown as PrismaService,
    { resolveReadScope: jest.fn(async () => ({ projectId: scope, projectName: null })) } as unknown as ProjectAccessService,
    { get: jest.fn(async () => ({})) } as unknown as ItemsService,
    { readSegments } as unknown as ValuationService,
    {} as unknown as CustomFieldsService,
  );
  const context: TenantContext = { companyId: COMPANY, userId: USER, role: Role.STORES_MANAGER, homeProjectId: null, db: db as never };
  return { ledgers, service, readSegments, run: (fn) => tenantStorage.run(context, fn) };
}

const day = (d: number) => new Date(T0 + d * DAY).toISOString().slice(0, 10);

type CardBody = Awaited<ReturnType<ItemCardService['card']>>;
const project = (body: CardBody) => ({
  rows: body.rows.map((r) => line(r.id, r.runningBalance, r.voided, r.inBalance, r.negative, r.unitCost)),
  opening: fig(body.openingBalance),
  balance: fig(body.balance),
  pricePendingCount: body.pricePendingCount,
  more: body.nextCursor !== null,
});

/** Every page of one query, following `nextCursor`, each compared with the oracle at the same cursor. */
async function walkAndCompare(f: Fixture, scope: string | null, window: { from?: number; to?: number }, limit: number): Promise<number> {
  const from = window.from === undefined ? undefined : new Date(T0 + window.from * DAY);
  const to = window.to === undefined ? undefined : new Date(T0 + (window.to + 1) * DAY - 1);
  const projectIds = scope ? [scope] : [...f.ledgers.keys()];
  let cursor: string | undefined;
  let cursorKey: MovementOrderKey | undefined;
  let pages = 0;
  for (;;) {
    const query = {
      limit,
      ...(window.from === undefined ? {} : { from: day(window.from) }),
      ...(window.to === undefined ? {} : { to: day(window.to) }),
      ...(cursor ? { cursor } : {}),
      ...(scope ? { projectId: scope } : {}),
    } as ItemCardQuery;
    const body = await f.run(() => f.service.card(ITEM, query));
    const expected = oracle(f.ledgers, projectIds, { from, to, cursor: cursorKey, limit });
    expect(project(body)).toEqual(expected);
    pages += 1;
    if (body.nextCursor === null) return pages;
    cursor = body.nextCursor;
    const last = body.rows.at(-1)!;
    // A row does not carry its createdAt (D-210); the cursor does: [occurredAt, createdAt, id].
    const [, createdAt] = JSON.parse(Buffer.from(body.nextCursor, 'base64url').toString('utf8')) as [string, string, string];
    cursorKey = { id: last.id, occurredAt: new Date(last.occurredAt), createdAt: new Date(createdAt) };
  }
}

describe('ItemCardService.card from ledger checkpoints (M24 Task 6)', () => {
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

  function ledgersFor(seed: number): Map<string, Row[]> {
    const rand = rng(seed);
    const counter = { n: 0 };
    // Generated one project after the other, then entered in an interleaved order is not needed: the dates interleave.
    return new Map(PROJECTS.map((p) => [p, ledger(p, rand, 14 + Math.floor(rand() * 10), counter)]));
  }

  it.each(SEEDS)('equals the whole-ledger card on every page, window and scope, trusted or not (seed %i)', async (seed) => {
    const ledgers = ledgersFor(seed);
    for (const every of [1, 3]) {
      for (const trust of [true, false]) {
        const trusted = new Map(PROJECTS.map((p) => [p, trust]));
        for (const scope of [null, ...PROJECTS]) {
          const f = fixture(ledgers, every, trusted, scope);
          for (const window of [{}, { from: 3 }, { to: 6 }, { from: 2, to: 7 }, { from: 5, to: 5 }]) {
            for (const limit of [1, 2, 4, 200]) await walkAndCompare(f, scope, window, limit);
          }
        }
      }
    }
  });

  it('merges projects whose checkpoints differ: one trusted at K = 2, the other read in full', async () => {
    const ledgers = ledgersFor(11);
    const f = fixture(ledgers, 2, new Map([[PROJECTS[0]!, true], [PROJECTS[1]!, false]]), null);
    expect(await walkAndCompare(f, null, { from: 2 }, 3)).toBeGreaterThan(2);
  });

  it('reads each project in one statement per round, resuming from a checkpoint, and restarts before a return source', async () => {
    let restarted = 0;
    for (const seed of SEEDS) {
      const ledgers = ledgersFor(seed);
      const f = fixture(ledgers, 1, new Map(PROJECTS.map((p) => [p, true])), null);
      await walkAndCompare(f, null, { from: 4 }, 3);
      const calls = f.readSegments.mock.calls as [LedgerKey, SegmentRequest[]][];
      // Page, closing and (with a cursor and a window) opening, in one call.
      expect(calls.every(([, requests]) => requests.length === 2 || requests.length === 3)).toBe(true);
      restarted += calls.filter(([, requests]) => requests.some((r) => r.checkpointBefore !== undefined)).length;
    }
    // Not vacuous: the generated ledgers do reach the restart.
    expect(restarted).toBeGreaterThan(0);
  });

  /** A hand-written row: `at` is its occurredAt in ms after T0; createdAt is entry order. */
  let entered = 0;
  const row = (projectId: string, at: number, type: 'RECEIPT' | 'ISSUE', qty: string, unitPrice: string | null = null): Row => {
    entered += 1;
    return {
      id: `${entered.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`,
      projectId,
      occurredAt: new Date(T0 + at),
      createdAt: new Date(T0 + 30 * DAY + entered),
      type: MovementType[type],
      direction: type === 'RECEIPT' ? MovementDirection.IN : MovementDirection.OUT,
      qty: new Prisma.Decimal(qty),
      unitPrice: unitPrice === null ? null : new Prisma.Decimal(unitPrice),
      pricePending: false,
      sourceUnitCost: null,
      sourceMovementId: null,
      voided: false,
      voidsMovementId: null,
      unitCost: null,
      totalValue: null,
    };
  };

  it("includes a row on the last millisecond of `to`'s day and leaves out the next one", async () => {
    const [a] = PROJECTS as [string];
    const rows = [row(a, 0, 'RECEIPT', '10', '5'), row(a, 3 * DAY - 1, 'RECEIPT', '1', '5'), row(a, 3 * DAY, 'RECEIPT', '100', '5')];
    const f = fixture(new Map([[a, rows]]), 1, new Map([[a, true]]), a);
    const body = await f.run(() => f.service.card(ITEM, { limit: 10, to: day(2), projectId: a } as ItemCardQuery));
    expect(body.rows.map((r) => r.id)).toEqual([rows[0]!.id, rows[1]!.id]);
    expect(body.balance.qty).toBe('11');
    await walkAndCompare(f, a, { to: 2 }, 1);
  });

  it('a project with no row before a position stays out of that position’s combined balance', async () => {
    const [a, b] = PROJECTS as [string, string];
    // A goes to -5 at an average of 100 on day 0; B has its first row on day 4. Combined with B's empty state, the
    // average of a negative quantity would read 0 instead of A's 100.
    const ledgers = new Map([
      [a, [row(a, 0, 'RECEIPT', '10', '100'), row(a, 3_600_000, 'ISSUE', '15')]],
      [b, [row(b, 4 * DAY, 'RECEIPT', '1', '7')]],
    ]);
    const f = fixture(ledgers, 1, new Map([[a, true], [b, true]]), null);
    const body = await f.run(() => f.service.card(ITEM, { limit: 10, from: day(2), to: day(3) } as ItemCardQuery));
    expect(body.openingBalance).toEqual({ qty: '-5', avgCost: '100', value: '-500' });
    expect(body.balance).toMatchObject({ qty: '-5', avgCost: '100', value: '-500' });
    await walkAndCompare(f, null, { from: 2, to: 3 }, 1);
    await walkAndCompare(f, null, {}, 1);
  });

  it('takes figures from the checkpoint it resumes from (positive control: a corrupted checkpoint moves the closing balance)', async () => {
    const ledgers = ledgersFor(3);
    const scope = PROJECTS[0]!;
    const rows = ledgers.get(scope)!;
    const checkpoints = replayFrom(ZERO_STATE, toEngine(rows), { ...WHOLE_LEDGER, checkpointEvery: 1 }).checkpoints;
    const last = checkpoints.at(-1)!;
    const corrupted = new Map([[scope, checkpoints.map((c) => (c === last ? { ...c, state: { ...c.state, qty: c.state.qty.plus(1000) } } : c))]]);
    const f = fixture(ledgers, 1, new Map([[scope, true]]), scope);
    f.readSegments.mockImplementation(fakeReadSegments(ledgers, corrupted, new Map([[scope, true]])));
    const body = await f.run(() => f.service.card(ITEM, { limit: 1, projectId: scope } as ItemCardQuery));
    const honest = oracle(ledgers, [scope], { limit: 1 });
    expect(dec(body.balance.qty).minus(honest.balance.split('/')[0]!).toString()).toBe('1000');
  });
});
