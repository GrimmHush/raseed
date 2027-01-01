import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  CustomFieldEntity,
  dayInZone,
  ERROR_CODES,
  IMPORT_TEMPLATES,
  IMPORT_UNDO_WINDOW_MS,
  ImportIssueCode,
  ImportKind,
  ImportStatus,
  pageSize,
  type CustomFieldEntityValue,
  type ImportIssue,
  type ImportJobDto,
  type ImportJobListItem,
  type ImportJobPage,
  type ImportKindValue,
  type ImportUndoBody,
  type PageQuery,
} from '@raseed/shared';
import type { AccessPayload } from '../auth/token.service';
import { AuditService, decodeCursor, encodeCursor } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { callerLocale } from '../reports/caller-locale';
import { currentTenant, type TenantContext, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { TenantSessionCheck, type SubscriptionGate } from '../tenancy/tenant-session-check';
import { canonicalJson, sha256Hex } from './canonical-json';
import { ImportUndoService } from './import-undo.service';
import { ImportPipelineRegistry } from './pipeline/registry';
import { isBlankCell } from './pipeline/row-schema';
import type { ImportPipeline, ParsedRow, PipelineContext } from './pipeline/types';
import { loadWorkbook, mapSheet, sheetRowsSha256 } from './workbook/read-workbook';
import { issuesFileName, writeIssuesWorkbook } from './workbook/write-issues';
import { templateFileName, writeTemplate, type TemplateCustomDef, type TemplateLists } from './workbook/write-template';
import type { AuditActionCode } from '../reports/report-labels';

/** D-039, A5: the upload's own transaction may run this long (validation of up to 5,000 rows). */
export const UPLOAD_TX_TIMEOUT_MS = 60_000;
/** D-039: the commit's request transaction (@TenantTransactionTimeout on the route). */
export const COMMIT_TX_TIMEOUT_MS = 120_000;
const LIST_LIMIT = 50;
/**
 * The first key of the two-int advisory lock that serialises commits of equal data (A6). Two-int
 * advisory keys never collide with one-bigint ones. The only other advisory lock is the sync ledger's
 * class 4044 (D-044).
 */
const IMPORT_LOCK_CLASS = 4_043;

/** The part of a multer memory-storage file this service reads. */
export interface UploadedImportFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

/** What the upload needs to open its own transaction (A5): the token's context and claims. */
export interface UploadSession {
  partial: Omit<TenantContext, 'db'>;
  auth: AccessPayload;
  /** D-049 (Ruling P-3): the upload is a write; its own transaction re-checks read-only too. */
  gate: SubscriptionGate;
}

/** Every column the API returns: never `rows` (D-039: the stored rows stay server-side). */
const DTO_SELECT = {
  id: true,
  kind: true,
  projectId: true,
  status: true,
  fileName: true,
  rowCount: true,
  issues: true,
  summary: true,
  createdAt: true,
  createdById: true,
  committedAt: true,
  committedById: true,
  reversedAt: true,
  reversedById: true,
} satisfies Prisma.ImportJobSelect;

type JobRow = Prisma.ImportJobGetPayload<{ select: typeof DTO_SELECT }>;

/** The history's columns: the DTO's without `issues`, whose counts the list query takes in SQL. */
const { issues: _issues, ...LIST_SELECT } = DTO_SELECT;

/** The file-level findings only the reader can make; a commit's re-validation carries them over. */
const READER_CODES = new Set<string>([ImportIssueCode.UNKNOWN_COLUMN, ImportIssueCode.EXAMPLE_ROW_EDITED]);

/**
 * A6, Ruling T3-a: the kinds whose second commit of the same data nothing else would refuse. MOVEMENTS
 * and OPENING_BALANCES would double the history (OPENING_BALANCES' own ALREADY_EXISTS catches it too,
 * but per row, after the fact); ASSETS names are not unique. ITEMS and PLAN_LINES re-validate into
 * ALREADY_EXISTS on their own, except ITEMS rows with no code (M37, D-235): each time they would be given new codes.
 */
const GUARDED_KINDS = new Set<ImportKindValue>(['MOVEMENTS', 'OPENING_BALANCES', 'ASSETS']);

/** Whether a second import of the same rows must be refused by what it holds, because no row of it would be. */
function repeatsUnseen(kind: ImportKindValue, rows: readonly ParsedRow[]): boolean {
  return GUARDED_KINDS.has(kind) || (kind === ImportKind.ITEMS && rows.some((r) => isBlankCell(r.cells['code'])));
}

const CUSTOM_ENTITY: Partial<Record<ImportKindValue, CustomFieldEntityValue>> = {
  ITEMS: CustomFieldEntity.ITEM,
  MOVEMENTS: CustomFieldEntity.MOVEMENT,
};

function invalidField(path: string): DomainException {
  return new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path, code: 'custom' }],
  });
}

/**
 * A set of NEGATIVE_BALANCE warnings as one comparable string: per position its row, column, the
 * stored movement's id (row-0 positions) and the balance there, sorted. Two sets with the same key
 * show the user the same positions at the same depths.
 */
export function negativeSetKey(issues: readonly ImportIssue[]): string {
  return JSON.stringify(
    issues
      .map((i) => JSON.stringify([i.row, i.column, i.detail?.['movementId'] ?? null, i.detail?.['balance'] ?? null]))
      .sort(),
  );
}

/**
 * Ruling T6-c: the sha256 of `negativeSetKey` over a job's NEGATIVE_BALANCE issues, null when there
 * are none. The web sends back the key of the job it displayed with `acceptNegative`, so an
 * acknowledgement covers exactly the set that user saw, even if another tab refreshed the job since.
 */
export function negativeKeyOf(issues: readonly ImportIssue[]): string | null {
  const negatives = issues.filter((i) => i.code === ImportIssueCode.NEGATIVE_BALANCE);
  return negatives.length === 0 ? null : sha256Hex(negativeSetKey(negatives));
}

/**
 * M17 (audit 11k): what a confirm would do, from the job's row count and issues. A commit is all or
 * nothing: any ERROR (a row's or the file's) makes the job INVALID and the commit refuses, so nothing is
 * written and every row is skipped. With none, every row is created. Every import kind only adds
 * records (an existing code or name is an error, never an update), so `update` is 0.
 */
export function plannedCounts(rowCount: number, issues: readonly ImportIssue[]): { create: number; update: number; skip: number } {
  return issues.some((i) => i.severity === 'ERROR') ? { create: 0, update: 0, skip: rowCount } : { create: rowCount, update: 0, skip: 0 };
}

function toDto(job: JobRow): ImportJobDto {
  return {
    id: job.id,
    kind: job.kind,
    projectId: job.projectId,
    status: job.status,
    fileName: job.fileName,
    rowCount: job.rowCount,
    issues: job.issues as unknown as ImportIssue[],
    summary: (job.summary as Record<string, unknown> | null) ?? null,
    createdAt: job.createdAt.toISOString(),
    createdById: job.createdById,
    committedAt: job.committedAt?.toISOString() ?? null,
    committedById: job.committedById,
    reversedAt: job.reversedAt?.toISOString() ?? null,
    reversedById: job.reversedById,
    negativeKey: negativeKeyOf(job.issues as unknown as ImportIssue[]),
    planned: plannedCounts(job.rowCount, job.issues as unknown as ImportIssue[]),
  };
}

/**
 * multer 1.4 (busboy) reads a multipart file name as latin1, so a UTF-8 name such as an Arabic one
 * arrives as mojibake. Re-read its bytes as UTF-8 unless that is not valid UTF-8, or the name
 * already holds characters latin1 cannot (a client that sent it encoded). Directory parts and
 * control characters are dropped; the column holds 255 characters.
 */
export function decodeFileName(raw: string): string {
  let name = raw;
  // Every code unit fits in a byte: it may be UTF-8 read as latin1.
  if (Array.from(raw).every((ch) => ch.charCodeAt(0) <= 0xff)) {
    const utf8 = Buffer.from(raw, 'latin1').toString('utf8');
    if (!utf8.includes('\uFFFD')) name = utf8;
  }
  const kept = Array.from(name.replace(/^.*[/\\]/, ''))
    .filter((ch) => ch.charCodeAt(0) >= 0x20 && ch.charCodeAt(0) !== 0x7f)
    .join('')
    .trim();
  return Array.from(kept).slice(0, 255).join('') || 'import.xlsx';
}

/**
 * Import jobs (D-039): template download, upload (parse, validate, save the job and its report) and
 * commit (re-validate under the job's lock, then write through the kind's pipeline). Every route is
 * STORES_MANAGER's (the controller's @Roles).
 */
@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ImportPipelineRegistry,
    private readonly projects: ProjectAccessService,
    private readonly customFields: CustomFieldsService,
    private readonly audit: AuditService,
    private readonly undoer: ImportUndoService,
    private readonly clock: Clock,
  ) {}

  /** The company's active custom fields a kind's template offers, as the template names them. */
  private async customDefs(kind: ImportKindValue): Promise<TemplateCustomDef[]> {
    const entity = CUSTOM_ENTITY[kind];
    if (!entity) return [];
    const defs = await this.customFields.listActive(entity);
    return defs.map((d) => ({ key: d.key, labelEn: d.labelEn ?? '', labelAr: d.labelAr ?? '', type: d.type, required: d.required }));
  }

  /**
   * M17 (audit 11j): the values the ITEMS template offers as dropdowns, the company's own: the units its
   * items use and the names of its categories (English and Arabic, as the importer matches either).
   * Other kinds list only fixed values. Read in the request transaction, so RLS scopes them.
   */
  private async templateLists(kind: ImportKindValue): Promise<TemplateLists> {
    if (kind !== 'ITEMS') return {};
    const [units, categories] = await Promise.all([
      this.prisma.db.item.findMany({ where: { active: true }, distinct: ['unit'], select: { unit: true }, orderBy: { unit: 'asc' }, take: 1000 }),
      // 500 categories, each with at most two names: at most the 1000 names a list holds (the writer caps again after dedupe).
      this.prisma.db.category.findMany({ select: { nameEn: true, nameAr: true }, orderBy: { createdAt: 'asc' }, take: 500 }),
    ]);
    return {
      units: units.map((u) => u.unit),
      categories: categories.flatMap((c) => [c.nameEn, c.nameAr]).filter((n): n is string => n !== null && n !== ''),
    };
  }

  /** The template workbook in the caller's language (D-040). Runs in the request transaction. */
  async template(kind: ImportKindValue): Promise<{ file: Buffer; fileName: string }> {
    const [locale, customDefs, lists] = await Promise.all([callerLocale(this.prisma), this.customDefs(kind), this.templateLists(kind)]);
    return { file: await writeTemplate(kind, { locale, customDefs, lists }), fileName: templateFileName(kind) };
  }

  /**
   * A6: `ALREADY_IMPORTED` (row 0, ERROR, `detail { jobId, fileName, committedAt }`, the earlier job,
   * so the preview and the issue report can name it) when a COMMITTED job of the same kind and
   * project (none for ASSETS) holds the same rows (`rowsSha256`: the same data, whatever bytes the
   * file was saved with). Null for the other kinds or when there is none.
   */
  private async alreadyImported(kind: ImportKindValue, projectId: string | null, rowsSha256: string): Promise<ImportIssue | null> {
    const earlier = await this.prisma.db.importJob.findFirst({
      where: { kind, projectId, rowsSha256, status: ImportStatus.COMMITTED },
      select: { id: true, fileName: true, committedAt: true },
      orderBy: { committedAt: 'asc' },
    });
    if (!earlier) return null;
    const detail = { jobId: earlier.id, fileName: earlier.fileName, committedAt: earlier.committedAt?.toISOString() };
    return { row: 0, column: null, code: ImportIssueCode.ALREADY_IMPORTED, severity: 'ERROR', detail };
  }

  private pipelineFor(kind: ImportKindValue): ImportPipeline {
    const pipeline = this.registry.get(kind);
    if (!pipeline) throw invalidField('kind');
    return pipeline;
  }

  /**
   * A5. Called from a @ManualTenantTransaction route: no transaction is open. Everything up to and
   * including the workbook load uses no database, so a slow client or a large file holds no pooled
   * connection. Then ONE transaction (60 s) re-checks the session, checks the project, maps the
   * header against the company's custom fields, validates through the pipeline and saves the job.
   */
  async upload(
    file: UploadedImportFile | undefined,
    kind: ImportKindValue,
    projectId: string | null,
    session: UploadSession,
  ): Promise<ImportJobDto> {
    const pipeline = this.pipelineFor(kind);
    const template = IMPORT_TEMPLATES[kind];
    if (template.needsProject !== (projectId !== null)) throw invalidField('projectId');
    if (!file || !Buffer.isBuffer(file.buffer)) throw invalidField('file');

    const sheet = await loadWorkbook(file.buffer);
    const fileSha256 = sha256Hex(file.buffer);
    // Rulings F-8, F-8b: from the sheet's built-in columns, so a custom field created since cannot change it.
    const rowsSha256 = sheetRowsSha256(sheet, template);
    const fileName = decodeFileName(file.originalname);

    return this.prisma.runInTenant(
      session.partial,
      async (db) => {
        await TenantSessionCheck.verify(db, session.auth, session.gate);
        if (projectId !== null) {
          await this.projects.assertCanAccess(projectId);
          await this.projects.assertWritable(projectId);
        }
        const read = mapSheet(sheet, template, await this.customDefs(kind));
        // Ruling T2-a: nothing to import (an untouched template) is refused, after the header
        // check so a wrong file still names its missing columns. Throwing rolls back: no job.
        if (read.rows.length === 0) throw new DomainException(ERROR_CODES.IMPORT_NO_ROWS, HttpStatus.UNPROCESSABLE_ENTITY);
        const ctx: PipelineContext = {
          jobId: randomUUID(),
          projectId,
          date1904: read.date1904,
          acceptNegative: false,
          createdAt: new Date(),
        };
        const duplicate = repeatsUnseen(kind, read.rows) ? await this.alreadyImported(kind, projectId, rowsSha256) : null;
        const { issues, days } = await pipeline.validate(read.rows, ctx);
        const all = [...read.issues, ...(duplicate ? [duplicate] : []), ...issues];
        const job = await db.importJob.create({
          data: tenantCreate<Prisma.ImportJobUncheckedCreateInput>({
            id: ctx.jobId,
            kind,
            projectId,
            status: all.some((i) => i.severity === 'ERROR') ? ImportStatus.INVALID : ImportStatus.VALIDATED,
            fileName,
            fileSha256,
            rowsSha256,
            date1904: read.date1904,
            rowCount: read.rows.length,
            rows: read.rows as unknown as Prisma.InputJsonValue,
            issues: all as unknown as Prisma.InputJsonValue,
            // D-217: the days the file was read as, for the preview; a commit replaces them with its counts.
            ...(days ? { summary: days } : {}),
            createdById: requireUserId(),
            createdAt: ctx.createdAt,
          }),
          select: DTO_SELECT,
        });
        return toDto(job);
      },
      { timeoutMs: UPLOAD_TX_TIMEOUT_MS },
    );
  }

  /** Whether the project is archived. A project the caller cannot see is still NOT_FOUND (`assertWritable`'s rule). */
  private async isArchived(projectId: string): Promise<boolean> {
    try {
      await this.projects.assertWritable(projectId);
      return false;
    } catch (error) {
      if (error instanceof DomainException && error.code === ERROR_CODES.PROJECT_ARCHIVED) return true;
      throw error;
    }
  }

  /**
   * The newest jobs, without rows or issues: only the count of each severity (Ruling T2-c), counted
   * in SQL over the `issues` jsonb, so a list of 50 jobs never loads their (up to 5,000-row) issues.
   * Both queries run on the tenant client: RLS scopes them to the company.
   */
  async list(query: PageQuery = {}): Promise<ImportJobListItem[] | ImportJobPage> {
    const size = pageSize(query);
    const after = query.cursor !== undefined ? decodeCursor(query.cursor) : null;
    const db = this.prisma.db;
    const found = await db.importJob.findMany({
      select: LIST_SELECT,
      where: after ? { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { lt: after.id } }] } : undefined,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: size === null ? LIST_LIMIT : size + 1,
    });
    const jobs = size === null ? found : found.slice(0, size);
    const items = await this.withCounts(jobs);
    if (size === null) return items;
    const last = jobs[jobs.length - 1];
    return { imports: items, nextCursor: last && found.length > jobs.length ? encodeCursor({ at: last.createdAt, id: last.id }) : null };
  }

  /** The page's jobs with their severity counts; one query for the page's ids only. */
  private async withCounts(jobs: Prisma.ImportJobGetPayload<{ select: typeof LIST_SELECT }>[]): Promise<ImportJobListItem[]> {
    const db = this.prisma.db;
    if (jobs.length === 0) return [];
    const counts = await db.$queryRaw<{ id: string; errorCount: number; warningCount: number }[]>`
      SELECT "id",
        (SELECT count(*)::int FROM jsonb_array_elements("issues") AS i WHERE i->>'severity' = 'ERROR') AS "errorCount",
        (SELECT count(*)::int FROM jsonb_array_elements("issues") AS i WHERE i->>'severity' = 'WARNING') AS "warningCount"
      FROM "import_jobs" WHERE "id" = ANY(${jobs.map((j) => j.id)}::uuid[])`;
    const byId = new Map(counts.map((c) => [c.id, c]));
    return jobs.map((job) => ({
      id: job.id,
      kind: job.kind,
      projectId: job.projectId,
      status: job.status,
      fileName: job.fileName,
      rowCount: job.rowCount,
      summary: (job.summary as Record<string, unknown> | null) ?? null,
      createdAt: job.createdAt.toISOString(),
      createdById: job.createdById,
      committedAt: job.committedAt?.toISOString() ?? null,
      committedById: job.committedById,
      reversedAt: job.reversedAt?.toISOString() ?? null,
      reversedById: job.reversedById,
      errorCount: byId.get(job.id)?.errorCount ?? 0,
      warningCount: byId.get(job.id)?.warningCount ?? 0,
    }));
  }

  /** One job and its issues, without its rows. Another company's job reads as NOT_FOUND (RLS). */
  async get(id: string): Promise<ImportJobDto> {
    const job = await this.prisma.db.importJob.findFirst({ where: { id }, select: DTO_SELECT });
    if (!job) throw DomainException.notFound('importJob');
    return toDto(job);
  }

  /**
   * The issue report (Task 5): the job's stored rows and issues as a workbook that re-uploads after
   * fixing, in the caller's language. Filename `import-issues-<kind>-<company-day>.xlsx`. Another
   * company's job reads as NOT_FOUND (RLS). Runs in the request transaction. O7 (D-130): the report holds
   * company rows, so it writes one IMPORT_ISSUES_EXPORTED audit row before the workbook is written; a job
   * not found writes none, and the blank template (no company data) is never audited.
   */
  async issueReport(id: string): Promise<{ file: Buffer; fileName: string }> {
    const job = await this.prisma.db.importJob.findFirst({ where: { id }, select: { kind: true, rows: true, issues: true, date1904: true } });
    if (!job) throw DomainException.notFound('importJob');
    await this.audit.record({ action: 'IMPORT_ISSUES_EXPORTED' satisfies AuditActionCode, entity: 'ImportJob', entityId: id, after: { jobId: id, kind: job.kind } });
    const [locale, customDefs, company] = await Promise.all([
      callerLocale(this.prisma),
      this.customDefs(job.kind),
      this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } }),
    ]);
    const file = await writeIssuesWorkbook(
      {
        kind: job.kind,
        date1904: job.date1904,
        rows: job.rows as unknown as ParsedRow[],
        issues: job.issues as unknown as ImportIssue[],
        customDefs,
        timezone: company.timezone,
      },
      IMPORT_TEMPLATES[job.kind],
      locale,
    );
    return { file, fileName: issuesFileName(job.kind, dayInZone(new Date(), company.timezone)) };
  }

  /**
   * D-039. Locks the job row, then: COMMITTED gives 409 IMPORT_ALREADY_COMMITTED, INVALID gives 422
   * IMPORT_HAS_ERRORS. Otherwise the stored rows are validated again under the lock, since the
   * catalog may have changed since the upload. New errors are saved and the job turns INVALID: that
   * returns normally (200), so the new state commits and nothing else is written. With no error the
   * pipeline writes, then the job turns COMMITTED with its summary, and one IMPORT_COMMITTED audit
   * row is written. Any unexpected failure throws, and the whole transaction, job included, rolls
   * back: the job stays VALIDATED and can be retried.
   */
  async commit(id: string, acceptNegative: boolean, negativeKey?: string): Promise<ImportJobDto> {
    const db = this.prisma.db;
    const locked = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "import_jobs" WHERE "id" = ${id}::uuid FOR UPDATE`;
    if (locked.length === 0) throw DomainException.notFound('importJob');
    const job = await db.importJob.findFirst({
      where: { id },
      select: { ...DTO_SELECT, rows: true, date1904: true, rowsSha256: true },
    });
    if (!job) throw DomainException.notFound('importJob');
    if (job.status === ImportStatus.COMMITTED) throw DomainException.conflict(ERROR_CODES.IMPORT_ALREADY_COMMITTED, { id });
    // D-121: an undone job is never written again (its stamps would break the status CHECKs); re-upload the file.
    if (job.status === ImportStatus.REVERSED) throw DomainException.conflict(ERROR_CODES.IMPORT_ALREADY_REVERSED, { id });
    if (job.status === ImportStatus.INVALID) {
      throw new DomainException(ERROR_CODES.IMPORT_HAS_ERRORS, HttpStatus.UNPROCESSABLE_ENTITY, { id });
    }

    const pipeline = this.pipelineFor(job.kind);
    const readerIssues = (job.issues as unknown as ImportIssue[]).filter((i) => READER_CODES.has(i.code));
    const markInvalid = async (all: ImportIssue[]) =>
      toDto(
        await db.importJob.update({
          where: { id },
          data: { status: ImportStatus.INVALID, issues: all as unknown as Prisma.InputJsonValue },
          select: DTO_SELECT,
        }),
      );
    if (job.projectId !== null) {
      await this.projects.assertCanAccess(job.projectId);
      // Review Focus 5: a project archived since the upload is a finding of this commit, saved on the
      // job (row 0) like any other, not a refusal that would leave the job VALIDATED.
      if (await this.isArchived(job.projectId)) {
        return markInvalid([
          ...readerIssues,
          { row: 0, column: null, code: ImportIssueCode.PROJECT_ARCHIVED, severity: 'ERROR', detail: { projectId: job.projectId } },
        ]);
      }
    }
    // A6 (Ruling T3-a): the same data already committed. Two commits of equal jobs each hold only their
    // own job row, so they are serialised on a transaction-scoped advisory lock keyed by (company,
    // kind, project, rowsSha256), taken before the query: the second waits for the first to end, and
    // under READ COMMITTED its query then sees the first's COMMITTED job. Taken after the job lock and
    // before the ledger locks, the one order every commit shares.
    const rows = job.rows as unknown as ParsedRow[];
    if (repeatsUnseen(job.kind, rows)) {
      const { companyId } = currentTenant();
      const key = `${companyId}:${job.kind}:${job.projectId ?? ''}:${job.rowsSha256}`;
      await db.$executeRaw`SELECT pg_advisory_xact_lock(${IMPORT_LOCK_CLASS}::int, hashtext(${key}))`;
      const duplicate = await this.alreadyImported(job.kind, job.projectId, job.rowsSha256);
      if (duplicate) return markInvalid([...readerIssues, duplicate]);
    }
    const ctx: PipelineContext = {
      jobId: job.id,
      projectId: job.projectId,
      date1904: job.date1904,
      acceptNegative,
      createdAt: job.createdAt,
    };
    // D-043 step 1: the ledgers the rows name are locked before anything is re-read.
    if (pipeline.lockLedgers) ctx.lockedItemIds = await pipeline.lockLedgers(rows, ctx);
    const { issues, plan } = await pipeline.validate(rows, ctx);
    const all = [...readerIssues, ...issues];

    if (all.some((i) => i.severity === 'ERROR')) return markInvalid(all);
    // D-042 (Ruling T4a-e): `acceptNegative` covers only the negative positions the user was shown.
    // If the re-validation finds a different set (the ledger changed since the upload), the fresh
    // issues are saved, the job stays VALIDATED, nothing else is written, and the job is returned
    // (200, not COMMITTED) for the user to review and confirm again.
    const negatives = all.filter((i) => i.code === ImportIssueCode.NEGATIVE_BALANCE);
    const shown = (job.issues as unknown as ImportIssue[]).filter((i) => i.code === ImportIssueCode.NEGATIVE_BALANCE);
    if (negativeSetKey(negatives) !== negativeSetKey(shown)) {
      return toDto(
        await db.importJob.update({ where: { id }, data: { issues: all as unknown as Prisma.InputJsonValue }, select: DTO_SELECT }),
      );
    }
    // Ruling T6-c: an acknowledgement names the set it covers. A key other than the fresh set's (the
    // caller displayed an older version of the job, e.g. in another tab) writes nothing: the refreshed
    // issues are saved if they changed and the job is returned VALIDATED, as for a changed set.
    // Ruling T6-d: with no fresh negative set there is nothing to acknowledge, so the key is not checked
    // (the changed-set rule above has already refreshed a job whose shown set is now gone).
    if (acceptNegative && negatives.length > 0 && negativeKey !== negativeKeyOf(negatives)) {
      if (canonicalJson(all) === canonicalJson(job.issues)) return toDto(job);
      return toDto(
        await db.importJob.update({ where: { id }, data: { issues: all as unknown as Prisma.InputJsonValue }, select: DTO_SELECT }),
      );
    }
    // The same set, not acknowledged: refused, nothing saved; the job stays VALIDATED to be confirmed.
    if (negatives.length > 0 && !acceptNegative) {
      throw new DomainException(ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED, HttpStatus.UNPROCESSABLE_ENTITY, { id, negatives });
    }

    // T6-d: acceptNegative only means something for a set the user was shown. Without one it is ignored,
    // so the write keeps A3's backstop (`assertNoNewNegatives`) instead of the plain recompute.
    const summary = await pipeline.commit(plan, { ...ctx, acceptNegative: acceptNegative && negatives.length > 0 });
    const userId = requireUserId();
    const committed = await db.importJob.update({
      where: { id },
      data: {
        status: ImportStatus.COMMITTED,
        issues: all as unknown as Prisma.InputJsonValue,
        summary,
        committedById: userId,
        committedAt: new Date(),
      },
      select: DTO_SELECT,
    });
    await this.audit.record({
      action: 'IMPORT_COMMITTED',
      entity: 'ImportJob',
      entityId: id,
      after: { jobId: id, kind: job.kind, projectId: job.projectId, summary },
    });
    return toDto(committed);
  }

  /**
   * POST /imports/:id/undo (O1, C22-C24, D-121), in the request transaction, all or nothing:
   *
   *  1. the job row `FOR UPDATE` (a concurrent undo or commit of the same job waits, then reads its outcome);
   *  2. REVERSED is 409 IMPORT_ALREADY_REVERSED; INVALID or VALIDATED is 409 IMPORT_NOT_COMMITTED;
   *     `deactivateItems: true` on a kind other than ITEMS is 422 VALIDATION_FAILED;
   *  3. past `committedAt + 7 x 24 h` (`Clock`, exact milliseconds: the instant itself is still inside), or with
   *     no row carrying the job's id (committed before imports were tagged, C24), 409 IMPORT_UNDO_EXPIRED;
   *  4. the project's scope (`assertCanAccess`);
   *  5. the kind's reversal (`ImportUndoService`): the ledger locks, every unsafe reason, the write, and the
   *     final-state check -- any reason is 409 IMPORT_UNDO_UNSAFE and rolls everything back;
   *  6. the job turns REVERSED with `reversedAt`/`reversedById`; one IMPORT_REVERSED audit row
   *     `{ jobId, kind, projectId, counts, reason, mode }`.
   *
   * A reversed job no longer blocks a re-import of the same data: `alreadyImported` matches COMMITTED only (C24).
   */
  async undo(id: string, input: ImportUndoBody): Promise<ImportJobDto> {
    const db = this.prisma.db;
    const locked = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "import_jobs" WHERE "id" = ${id}::uuid FOR UPDATE`;
    if (locked.length === 0) throw DomainException.notFound('importJob');
    const job = await db.importJob.findFirst({ where: { id }, select: DTO_SELECT });
    if (!job) throw DomainException.notFound('importJob');
    if (job.status === ImportStatus.REVERSED) throw DomainException.conflict(ERROR_CODES.IMPORT_ALREADY_REVERSED, { id });
    if (job.status !== ImportStatus.COMMITTED || job.committedAt === null) {
      throw DomainException.conflict(ERROR_CODES.IMPORT_NOT_COMMITTED, { id, status: job.status });
    }
    if (input.deactivateItems === true && job.kind !== ImportKind.ITEMS) throw invalidField('deactivateItems');

    const now = this.clock.now();
    const expired = () => DomainException.conflict(ERROR_CODES.IMPORT_UNDO_EXPIRED, { id, committedAt: job.committedAt!.toISOString() });
    if (now.getTime() > job.committedAt.getTime() + IMPORT_UNDO_WINDOW_MS) throw expired();
    const target = { id, kind: job.kind, projectId: job.projectId };
    if (!(await this.undoer.hasTaggedRows(target))) throw expired();
    if (job.projectId !== null) await this.projects.assertCanAccess(job.projectId);

    const { counts, mode } = await this.undoer.undo(target, input);
    const reversed = await db.importJob.update({
      where: { id },
      data: { status: ImportStatus.REVERSED, reversedAt: now, reversedById: requireUserId() },
      select: DTO_SELECT,
    });
    await this.audit.record({
      action: 'IMPORT_REVERSED',
      entity: 'ImportJob',
      entityId: id,
      after: { jobId: id, kind: job.kind, projectId: job.projectId, counts, reason: input.reason, mode },
    });
    return toDto(reversed);
  }
}
