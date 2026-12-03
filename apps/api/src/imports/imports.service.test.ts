import { ERROR_CODES, type ImportIssue } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import type { CustomFieldsService } from '../custom-fields/custom-fields.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { decodeFileName, ImportsService } from './imports.service';
import type { ImportPipelineRegistry } from './pipeline/registry';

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

describe('ImportsService.commit: lock, gate and archived project (D-042, D-043, Review Focus 5)', () => {
  const PROJECT = '11111111-1111-4111-8111-111111111111';
  const JOB = '22222222-2222-4222-8222-222222222222';

  function setup(opts: { archived?: boolean; issues?: ImportIssue[] } = {}) {
    const calls: string[] = [];
    const job = {
      id: JOB, kind: 'MOVEMENTS', projectId: PROJECT, status: 'VALIDATED', fileName: 'm.xlsx', rowCount: 1,
      issues: [{ row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING' }], summary: null,
      createdAt: new Date('2026-12-01T00:00:00Z'), createdById: JOB, committedAt: null, committedById: null,
      rows: [{ row: 3, cells: {}, custom: {} }], date1904: false,
    };
    const db = {
      $queryRaw: jest.fn(async () => (calls.push('lockJob'), [{ id: JOB }])),
      importJob: {
        findFirst: jest.fn(async () => job),
        update: jest.fn(async (args: { data: { issues: unknown } }) => (calls.push('update'), { ...job, status: 'INVALID', issues: args.data.issues })),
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
    );
    return { service, calls, pipeline, db };
  }

  it('locks the ledgers after the job and the project checks, before re-validating, and passes the locked ids on', async () => {
    const { service, calls } = setup({ issues: [{ row: 3, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING' }] });
    await service.commit(JOB, false).catch(() => undefined);
    expect(calls.slice(0, 5)).toEqual(['lockJob', 'access', 'writable', 'lockLedgers', 'validate:item-1']);
  });

  it('a NEGATIVE_BALANCE warning without acceptNegative is refused with 422, nothing written or saved', async () => {
    const { service, calls, pipeline } = setup({ issues: [{ row: 3, column: 'qty', code: 'NEGATIVE_BALANCE', severity: 'WARNING' }] });
    const error = await service.commit(JOB, false).catch((e: unknown) => e);
    expect((error as DomainException).code).toBe(ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED);
    expect((error as DomainException).getStatus()).toBe(422);
    expect((error as DomainException).details).toEqual({ id: JOB, negatives: 1 });
    expect(pipeline.commit).not.toHaveBeenCalled();
    expect(calls).not.toContain('update');
  });

  it('an archived project turns the job INVALID with PROJECT_ARCHIVED on row 0, before any ledger lock', async () => {
    const { service, pipeline, db } = setup({ archived: true });
    const res = await service.commit(JOB, true);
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
