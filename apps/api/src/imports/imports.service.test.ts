import { ERROR_CODES, type ImportIssue } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import type { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import type { CustomFieldsService } from '../custom-fields/custom-fields.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import type { ImportUndoService } from './import-undo.service';
import { decodeFileName, ImportsService, negativeKeyOf, plannedCounts } from './imports.service';
import type { ImportPipelineRegistry } from './pipeline/registry';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';

describe('decodeFileName', () => {
  it('re-reads a UTF-8 name that multer decoded as latin1', () => {
    const mojibake = Buffer.from('أصناف.xlsx', 'utf8').toString('latin1');
    expect(decodeFileName(mojibake)).toBe('أصناف.xlsx');
  });

  it('keeps a latin1 name that is not valid UTF-8, and a name already decoded', () => {
    expect(decodeFileName('caf\u00e9.xlsx')).toBe('caf\u00e9.xlsx');
    expect(decodeFileName('أصناف.xlsx')).toBe('أصناف.xlsx');
  });

  it('drops directories and control characters, and caps the length', () => {
    expect(decodeFileName(String.raw`C:\Users\me\items.xlsx`)).toBe('items.xlsx');
    expect(decodeFileName('../../etc/items.xlsx')).toBe('items.xlsx');
    expect(decodeFileName('a\u0007b\u007f.xlsx')).toBe('ab.xlsx');
    expect(decodeFileName('x'.repeat(300))).toHaveLength(255);
    expect(decodeFileName('\u0001')).toBe('import.xlsx');
  });
});

describe('plannedCounts (audit 11k): the create, update and skip counts of the preview', () => {
  const err = (row: number, column: string | null = 'unit'): ImportIssue => ({ row, column, code: 'REQUIRED', severity: 'ERROR' });
  const warn = (row: number): ImportIssue => ({ row, column: 'category', code: 'NEW_CATEGORY', severity: 'WARNING' });

  it('a file with no error creates every row; no import kind updates an existing record', () => {
    expect(plannedCounts(12, [])).toEqual({ create: 12, update: 0, skip: 0 });
    expect(plannedCounts(12, [warn(3), warn(4)])).toEqual({ create: 12, update: 0, skip: 0 });
  });

  it('any error, a row\'s or the file\'s, means the all-or-nothing commit writes nothing: every row is skipped', () => {
    expect(plannedCounts(10, [err(2), err(2, 'qty'), warn(5)])).toEqual({ create: 0, update: 0, skip: 10 });
    expect(plannedCounts(10, [{ ...err(0, null), code: 'ALREADY_IMPORTED' as const }])).toEqual({ create: 0, update: 0, skip: 10 });
  });
});

describe('ImportsService.commit: lock, gate and archived project (D-042, D-043, Review Focus 5)', () => {
  const PROJECT = '11111111-1111-4111-8111-111111111111';
  const JOB = '22222222-2222-4222-8222-222222222222';

  const EARLIER = '33333333-3333-4333-8333-333333333333';

  function setup(opts: { archived?: boolean; issues?: ImportIssue[]; stored?: ImportIssue[]; earlier?: boolean; cells?: Record<string, unknown>; kind?: string } = {}) {
    const calls: string[] = [];
    const job = {
      id: JOB, kind: opts.kind ?? 'MOVEMENTS', projectId: opts.kind === 'ASSETS' || opts.kind === 'ITEMS' ? null : PROJECT, rowsSha256: 'a'.repeat(64), status: 'VALIDATED', fileName: 'm.xlsx', rowCount: 1,
      issues: [{ row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING' }, ...(opts.stored ?? [])], summary: null,
      createdAt: new Date('2026-12-01T00:00:00Z'), createdById: JOB, committedAt: null, committedById: null, reversedAt: null, reversedById: null,
      rows: [{ row: 3, cells: opts.cells ?? {}, custom: {} }], date1904: false,
    };
    const db = {
      $queryRaw: jest.fn(async () => (calls.push('lockJob'), [{ id: JOB }])),
      $executeRaw: jest.fn(async () => (calls.push('dupLock'), 1)),
      importJob: {
        // The job by id, or A6's query for a COMMITTED job with the same rows.
        findFirst: jest.fn(async (args: { where: { rowsSha256?: string } }) => {
          if (args.where.rowsSha256 === undefined) return job;
          calls.push('dupQuery');
          return opts.earlier ? { id: EARLIER } : null;
        }),
        update: jest.fn(async (args: { data: { issues: unknown; status?: string } }) => (calls.push('update'), { ...job, status: args.data.status ?? job.status, issues: args.data.issues })),
      },
    };
    const pipeline = {
      kind: 'MOVEMENTS',
      lockLedgers: jest.fn(async () => (calls.push('lockLedgers'), new Set(['item-1']))),
      validate: jest.fn(async (_rows: unknown, ctx: { lockedItemIds?: ReadonlySet<string> }) => {
        calls.push(`validate:${[...(ctx.lockedItemIds ?? [])].join(',')}`);
        return { issues: opts.issues ?? [], plan: {} };
      }),
      commit: jest.fn(async () => (calls.push('commit'), {})),
    };
    const projects = {
      assertCanAccess: jest.fn(async () => void calls.push('access')),
      assertWritable: jest.fn(async () => {
        calls.push('writable');
        if (opts.archived) throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId: PROJECT });
      }),
    };
    const service = new ImportsService(
      { db } as unknown as PrismaService,
      { get: () => pipeline } as unknown as ImportPipelineRegistry,
      projects as unknown as ProjectAccessService,
      {} as CustomFieldsService,
      {} as AuditService,
      {} as ImportUndoService,
      {} as Clock,
    );
    // The commit reads the tenant (the advisory lock's key, the audit's user) as a request would.
    const run = <T>(fn: () => Promise<T>) => tenantStorage.run({ companyId: 'c1', userId: 'u1', db } as unknown as TenantContext, fn);
    return { service, calls, pipeline, db, run };
  }

  const neg = (balance: string, extra: Record<string, unknown> = {}): ImportIssue => ({
    row: 3, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING', detail: { balance, itemCode: 'CEM-001', day: '2026-08-20', ...extra },
  });

  it('locks the ledgers after the job and the project checks, before re-validating, and passes the locked ids on', async () => {
    const { service, calls, run } = setup({ issues: [neg('-5')], stored: [neg('-5')] });
    await run(() => service.commit(JOB, false)).catch(() => undefined);
    expect(calls.slice(0, 7)).toEqual(['lockJob', 'access', 'writable', 'dupLock', 'dupQuery', 'lockLedgers', 'validate:item-1']);
  });

  it('A6: the same rows already committed turn the job INVALID with ALREADY_IMPORTED on row 0, before any ledger lock', async () => {
    const { service, pipeline, db, run, calls } = setup({ earlier: true });
    const res = await run(() => service.commit(JOB, true));
    expect(res.status).toBe('INVALID');
    expect(res.issues).toEqual([
      { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING' },
      { row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR', detail: { jobId: EARLIER } },
    ]);
    // The advisory lock is taken before the query that must see a concurrent twin's commit.
    expect(calls.indexOf('dupLock')).toBeLessThan(calls.indexOf('dupQuery'));
    expect(db.importJob.findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ where: { kind: 'MOVEMENTS', projectId: PROJECT, rowsSha256: 'a'.repeat(64), status: 'COMMITTED' } }),
    );
    expect(pipeline.lockLedgers).not.toHaveBeenCalled();
    expect(pipeline.validate).not.toHaveBeenCalled();
  });

  it('A6 guards ASSETS (no project) and OPENING_BALANCES too, and not ITEMS with codes, whose re-validation finds ALREADY_EXISTS itself', async () => {
    const assets = setup({ kind: 'ASSETS', earlier: true });
    const res = await assets.run(() => assets.service.commit(JOB, false));
    expect(res.issues.map((i) => i.code)).toEqual(['UNKNOWN_COLUMN', 'ALREADY_IMPORTED']);
    expect(assets.db.importJob.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ kind: 'ASSETS', projectId: null }) }));

    const ob = setup({ kind: 'OPENING_BALANCES', earlier: true });
    const obRes = await ob.run(() => ob.service.commit(JOB, false));
    expect(obRes.issues.map((i) => i.code)).toEqual(['UNKNOWN_COLUMN', 'ALREADY_IMPORTED']);
    expect(ob.pipeline.lockLedgers).not.toHaveBeenCalled();

    const items = setup({ kind: 'ITEMS', earlier: true, cells: { code: { t: 's', v: 'CEM-01' } } });
    await items.run(() => items.service.commit(JOB, false)).catch(() => undefined);
    expect(items.calls).not.toContain('dupLock');
    expect(items.calls).not.toContain('dupQuery');
  });

  it('M37: ITEMS rows with no code are guarded, as each import would give them new ones', async () => {
    const items = setup({ kind: 'ITEMS', earlier: true, cells: { code: { t: 's', v: ' ' } } });
    const res = await items.run(() => items.service.commit(JOB, false));
    expect(res.issues.map((i) => i.code)).toEqual(['UNKNOWN_COLUMN', 'ALREADY_IMPORTED']);
  });

  it('the NEGATIVE_BALANCE warnings the user was shown, not acknowledged, are refused with 422, nothing written or saved', async () => {
    const { service, calls, pipeline, run } = setup({ issues: [neg('-5')], stored: [neg('-5')] });
    const error = await run(() => service.commit(JOB, false)).catch((e: unknown) => e);
    expect((error as DomainException).code).toBe(ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED);
    expect((error as DomainException).getStatus()).toBe(422);
    expect((error as DomainException).details).toEqual({ id: JOB, negatives: [neg('-5')] });
    expect(pipeline.commit).not.toHaveBeenCalled();
    expect(calls).not.toContain('update');
  });

  it('acknowledged warnings that are still the same commit', async () => {
    const { service, pipeline, run } = setup({ issues: [neg('-5')], stored: [neg('-5')] });
    await run(() => service.commit(JOB, true, negativeKeyOf([neg('-5')])!)).catch(() => undefined); // the audit service is a stub
    expect(pipeline.commit).toHaveBeenCalledTimes(1);
  });

  it('Ruling T6-c: an acknowledgement with the key of another set writes nothing and returns the job VALIDATED', async () => {
    const { service, pipeline, run } = setup({ issues: [neg('-5')], stored: [neg('-5')] });
    const res = await run(() => service.commit(JOB, true, negativeKeyOf([neg('-2')])!));
    expect(res.status).toBe('VALIDATED');
    expect(res.negativeKey).toBe(negativeKeyOf([neg('-5')]));
    expect(pipeline.commit).not.toHaveBeenCalled();
  });

  it('Ruling T6-d: acceptNegative on a job with no negative set commits, with the backstop kept on', async () => {
    const { service, pipeline, run } = setup({ issues: [], stored: [] });
    await run(() => service.commit(JOB, true, 'c'.repeat(64))).catch(() => undefined); // the audit service is a stub
    expect(pipeline.commit).toHaveBeenCalledTimes(1);
    expect(pipeline.commit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ acceptNegative: false }));
  });

  it('negativeKeyOf is null without negatives and ignores issue order and other codes', () => {
    expect(negativeKeyOf([])).toBeNull();
    const other: ImportIssue = { row: 2, column: 'unit', code: 'REQUIRED', severity: 'ERROR' };
    expect(negativeKeyOf([other])).toBeNull();
    const a = neg('-5');
    const b = neg('-1', { movementId: 'm9' });
    expect(negativeKeyOf([a, other, b])).toBe(negativeKeyOf([b, a]));
    expect(negativeKeyOf([a])).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['a new position', [neg('-5'), neg('-1', { movementId: 'm9' })], [neg('-5')]],
    ['a deeper position', [neg('-7')], [neg('-5')]],
    ['a position gone', [], [neg('-5')]],
  ])('warnings that changed since the upload (%s) are saved and returned, VALIDATED, even with acceptNegative', async (_name, fresh, stored) => {
    const { service, pipeline, db, run } = setup({ issues: fresh, stored });
    const res = await run(() => service.commit(JOB, true));
    expect(res.status).toBe('VALIDATED');
    expect(res.issues).toEqual([{ row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING' }, ...fresh]);
    expect(db.importJob.update).toHaveBeenCalledWith(expect.objectContaining({ data: { issues: res.issues } }));
    expect(pipeline.commit).not.toHaveBeenCalled();
  });

  it('an archived project turns the job INVALID with PROJECT_ARCHIVED on row 0, before any ledger lock', async () => {
    const { service, pipeline, db, run } = setup({ archived: true });
    const res = await run(() => service.commit(JOB, true));
    expect(res.status).toBe('INVALID');
    expect(res.issues).toEqual([
      { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING' },
      { row: 0, column: null, code: 'PROJECT_ARCHIVED', severity: 'ERROR', detail: { projectId: PROJECT } },
    ]);
    expect(pipeline.lockLedgers).not.toHaveBeenCalled();
    expect(pipeline.validate).not.toHaveBeenCalled();
    expect(db.importJob.update).toHaveBeenCalledTimes(1);
  });
});

describe('ImportsService.upload: the pipeline registry', () => {
  it('refuses a kind with no registered pipeline with 422 VALIDATION_FAILED on kind, before reading the file', async () => {
    const service = new ImportsService(
      {} as PrismaService,
      { get: () => undefined } as unknown as ImportPipelineRegistry,
      {} as ProjectAccessService,
      {} as CustomFieldsService,
      {} as AuditService,
      {} as ImportUndoService,
      {} as Clock,
    );
    const error = await service.upload(undefined, 'OPENING_BALANCES', null, {} as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).getStatus()).toBe(422);
    expect((error as DomainException).code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect((error as DomainException).details).toEqual({ fields: [{ path: 'kind', code: 'custom' }] });
  });
});

describe('ImportsService.list (Ruling T2-c)', () => {
  it('counts each severity in SQL: the jobs are read without their issues', async () => {
    const JOB = '22222222-2222-4222-8222-222222222222';
    const row = {
      id: JOB, kind: 'ITEMS', projectId: null, status: 'INVALID', fileName: 'items.xlsx', rowCount: 3, summary: null,
      createdAt: new Date('2026-12-01T08:00:00Z'), createdById: JOB, committedAt: null, committedById: null, reversedAt: null, reversedById: null,
    };
    const db = {
      importJob: { findMany: jest.fn(async () => [row]) },
      $queryRaw: jest.fn(async () => [{ id: JOB, errorCount: 2, warningCount: 1 }]),
    };
    const service = new ImportsService(
      { db } as unknown as PrismaService,
      {} as ImportPipelineRegistry,
      {} as ProjectAccessService,
      {} as CustomFieldsService,
      {} as AuditService,
      {} as ImportUndoService,
      {} as Clock,
    );
    const listed = await service.list();
    const args = (db.importJob.findMany.mock.calls[0] as unknown as [{ select: Record<string, unknown> }])[0];
    expect(args.select).not.toHaveProperty('issues');
    expect(args.select).not.toHaveProperty('rows');
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(listed).toEqual([
      {
        id: JOB, kind: 'ITEMS', projectId: null, status: 'INVALID', fileName: 'items.xlsx', rowCount: 3, summary: null,
        createdAt: '2026-12-01T08:00:00.000Z', createdById: JOB, committedAt: null, committedById: null, reversedAt: null, reversedById: null, errorCount: 2, warningCount: 1,
      },
    ]);
  });
});
