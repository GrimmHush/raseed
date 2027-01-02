import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import { ERROR_CODES, ownField } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import type { TenantDb } from '../tenancy/tenant.extension';

/** One column of a sheet: an English header (the operator's language) and how to read the cell from a row. */
interface Column {
  header: string;
  value: (row: Record<string, unknown>) => unknown;
  /** Prisma scalar type, which decides how the cell is written. */
  type: string;
  /** A `@db.Date` column: a calendar day, not an instant, so no time and no "(UTC)". */
  dateOnly?: boolean;
  isList: boolean;
}

/** The read surface every exported model shares. Typed loosely on purpose: the sheet list names the delegates. */
interface Delegate {
  count(args?: object): Promise<number>;
  findMany(args: object): Promise<Record<string, unknown>[]>;
}

interface SheetSpec {
  /** The worksheet name, exactly as D-053 lists it. */
  name: string;
  /** The Prisma model (its DMMF name) and the delegate on the tenant client. */
  model: Prisma.ModelName;
  delegate: keyof TenantDb;
  /** A deterministic order, ending in a unique key so cursor paging never skips or repeats a row. */
  orderBy: object[];
  /** The unique key of a row, as Prisma's `cursor`. */
  cursorOf: (row: Record<string, unknown>) => object;
  /** Explicit columns (an allowlist). Omitted: every scalar column but `companyId`. */
  fields?: string[];
}

const byId = (row: Record<string, unknown>) => ({ id: row.id });
const createdThenId = [{ createdAt: 'asc' }, { id: 'asc' }];

/**
 * D-053: the sheets of the full export, in order, with headers in English. Users is an ALLOWLIST: no password
 * hash and no session fields (sessionVersion, activeDeviceId), and a column added to `users` later stays out
 * until someone adds it here. Every other sheet carries all of its table's scalar columns but the redundant
 * `companyId`, so a column added later is exported without anyone remembering to.
 */
export const FULL_EXPORT_SHEETS: readonly SheetSpec[] = [
  { name: 'Company', model: 'Company', delegate: 'company', orderBy: [{ id: 'asc' }], cursorOf: byId },
  { name: 'Projects', model: 'Project', delegate: 'project', orderBy: createdThenId, cursorOf: byId },
  {
    name: 'Users',
    model: 'User',
    delegate: 'user',
    orderBy: createdThenId,
    cursorOf: byId,
    fields: ['id', 'name', 'email', 'phone', 'role', 'homeProjectId', 'locale', 'active', 'lastLoginAt', 'createdAt', 'updatedAt'],
  },
  { name: 'Categories', model: 'Category', delegate: 'category', orderBy: createdThenId, cursorOf: byId },
  { name: 'Items', model: 'Item', delegate: 'item', orderBy: createdThenId, cursorOf: byId },
  {
    name: 'Movements',
    model: 'Movement',
    delegate: 'movement',
    orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    cursorOf: byId,
  },
  {
    name: 'Balances',
    model: 'ItemBalance',
    delegate: 'itemBalance',
    orderBy: [{ projectId: 'asc' }, { itemId: 'asc' }],
    cursorOf: (row) => ({ projectId_itemId: { projectId: row.projectId, itemId: row.itemId } }),
  },
  { name: 'Transfers', model: 'Transfer', delegate: 'transfer', orderBy: createdThenId, cursorOf: byId },
  { name: 'Transfer lines', model: 'TransferLine', delegate: 'transferLine', orderBy: [{ transferId: 'asc' }, { id: 'asc' }], cursorOf: byId },
  { name: 'Stock counts', model: 'StockCount', delegate: 'stockCount', orderBy: createdThenId, cursorOf: byId },
  { name: 'Stock count lines', model: 'StockCountLine', delegate: 'stockCountLine', orderBy: [{ countId: 'asc' }, { id: 'asc' }], cursorOf: byId },
  { name: 'Plan lines', model: 'PlanLine', delegate: 'planLine', orderBy: createdThenId, cursorOf: byId },
  // Ruling T6-b: company data D-053's first list missed. Import jobs and sync commands stay out (technical metadata).
  { name: 'Project list entries', model: 'ProjectListEntry', delegate: 'projectListEntry', orderBy: createdThenId, cursorOf: byId },
  {
    name: 'Project item settings',
    model: 'ProjectItemSetting',
    delegate: 'projectItemSetting',
    orderBy: [{ projectId: 'asc' }, { itemId: 'asc' }],
    cursorOf: (row) => ({ projectId_itemId: { projectId: row.projectId, itemId: row.itemId } }),
  },
  { name: 'Assets', model: 'Asset', delegate: 'asset', orderBy: createdThenId, cursorOf: byId },
  { name: 'Asset assignments', model: 'AssetAssignment', delegate: 'assetAssignment', orderBy: createdThenId, cursorOf: byId },
  { name: 'Field definitions', model: 'FieldDefinition', delegate: 'fieldDefinition', orderBy: [{ entity: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }], cursorOf: byId },
  { name: 'Edit requests', model: 'EditRequest', delegate: 'editRequest', orderBy: createdThenId, cursorOf: byId },
  { name: 'Invoices', model: 'Invoice', delegate: 'invoice', orderBy: [{ number: 'asc' }, { id: 'asc' }], cursorOf: byId },
  { name: 'Payments', model: 'Payment', delegate: 'payment', orderBy: [{ paidAt: 'asc' }, { id: 'asc' }], cursorOf: byId },
  { name: 'Audit log', model: 'AuditLog', delegate: 'auditLog', orderBy: [{ at: 'asc' }, { id: 'asc' }], cursorOf: byId },
];

/** D-053's ceiling per sheet, `EXPORT_TOO_LARGE` above it. */
const MAX_ROWS_PER_SHEET = 1_000_000;
/** Rows read per query, in a deterministic key order: bounded memory per page, no IN-list of ids. */
const PAGE = 1_000;
/** Excel's longest cell text. A longer value (a large audit `before`/`after`) is cut, and says so. */
const CELL_MAX = 32_767;
const DATETIME_FMT = 'yyyy-mm-dd hh:mm:ss';
const DATE_FMT = 'yyyy-mm-dd';

/** `createdAt` -> `Created at`, `projectId` -> `Project ID`, `nameEn` -> `Name (English)`. */
export function humanize(field: string): string {
  const words = field
    .replace(/En$/, ' (English)')
    .replace(/Ar$/, ' (Arabic)')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(' ')
    .map((w) => (w === 'Id' || w === 'id' ? 'ID' : w.toLowerCase()));
  const text = words.join(' ').replace(/\(english\)/, '(English)').replace(/\(arabic\)/, '(Arabic)');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function cell(value: unknown, column: Column): ExcelJS.CellValue {
  if (value === null || value === undefined) return null;
  if (column.isList && Array.isArray(value)) return clip(value.map(String).join(', '));
  if (value instanceof Date) return value;
  if (Prisma.Decimal.isDecimal(value)) return Number((value as Prisma.Decimal).toString());
  if (column.type === 'Json' || typeof value === 'object') return clip(JSON.stringify(value));
  if (typeof value === 'string') return clip(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  return clip(String(value));
}

function clip(text: string): string {
  return text.length <= CELL_MAX ? text : `${text.slice(0, CELL_MAX - 20)}… [truncated]`;
}

/**
 * D-053: the cancelled company's full workbook, read as the tenant. Runs inside the caller's tenant
 * transaction (PlatformService opens it in a system context with a 120 s timeout), so every read is scoped by
 * the tenancy extension and RLS like any request, and the `exportUsed` flag set in the same transaction rolls
 * back with a failed build.
 *
 * Built with exceljs's streaming `WorkbookWriter`, a page of rows at a time, each row committed as it is added
 * (M7), so memory holds one page plus the zipped output so far. The result is still returned as a buffer: the
 * transaction must finish (and `exportUsed` commit) before any byte reaches the client. D-053 caps each sheet at
 * 1,000,000 rows (`EXPORT_TOO_LARGE`, counted before anything is written).
 */
@Injectable()
export class FullExportService {
  /** D-053's ceiling. A getter, so it is readonly at runtime too; the e2e spies on it to prove the refusal without a million rows. */
  get maxRowsPerSheet(): number {
    return MAX_ROWS_PER_SHEET;
  }

  constructor(private readonly prisma: PrismaService) {}

  /** Refuses an oversized sheet, then writes the workbook. In the current tenant transaction. */
  async build(): Promise<Buffer> {
    const db = this.prisma.db;
    for (const sheet of FULL_EXPORT_SHEETS) {
      const rows = await this.delegate(db, sheet).count();
      if (rows > this.maxRowsPerSheet) {
        throw new DomainException(ERROR_CODES.EXPORT_TOO_LARGE, HttpStatus.CONFLICT, { sheet: sheet.name, rows, max: this.maxRowsPerSheet });
      }
    }
    return this.writeWorkbook(db);
  }

  /** Writes every sheet into an .xlsx buffer. Public so the e2e can inject a failure mid-build. */
  async writeWorkbook(db: TenantDb): Promise<Buffer> {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((resolve, reject) => {
      out.on('end', resolve);
      out.on('error', reject);
    });
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
    wb.creator = 'Raseed Stock';

    const itemFields = await db.fieldDefinition.findMany({
      where: { entity: 'ITEM' },
      orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
      select: { key: true, labelEn: true },
    });

    for (const sheet of FULL_EXPORT_SHEETS) {
      const columns = this.columns(sheet);
      if (sheet.model === 'Item') {
        for (const f of itemFields) {
          columns.push({
            header: `Custom: ${f.labelEn ?? f.key}`,
            type: 'String',
            isList: false,
            value: (row) => ownField(row.customFields as Record<string, unknown> | null, f.key) ?? null,
          });
        }
      }
      const ws = wb.addWorksheet(sheet.name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.columns = columns.map((c) => ({
        header: c.header,
        width: Math.max(12, Math.min(40, c.header.length + 4)),
        ...(c.type === 'DateTime' ? { style: { numFmt: c.dateOnly ? DATE_FMT : DATETIME_FMT } } : {}),
      }));
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).commit();

      let cursor: object | undefined;
      for (;;) {
        const page = await this.delegate(db, sheet).findMany({
          orderBy: sheet.orderBy,
          take: PAGE,
          ...(cursor ? { cursor, skip: 1 } : {}),
        });
        for (const row of page) ws.addRow(columns.map((c) => cell(c.value(row), c))).commit();
        if (page.length < PAGE) break;
        cursor = sheet.cursorOf(page[page.length - 1]!);
      }
      ws.commit();
    }
    await wb.commit();
    await done;
    return Buffer.concat(chunks);
  }

  private delegate(db: TenantDb, sheet: SheetSpec): Delegate {
    return db[sheet.delegate] as unknown as Delegate;
  }

  /** The sheet's columns from Prisma's own model description, so they track the schema. */
  private columns(sheet: SheetSpec): Column[] {
    const model = Prisma.dmmf.datamodel.models.find((m) => m.name === sheet.model);
    if (!model) throw new Error(`no Prisma model ${sheet.model}`);
    const scalars = model.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum');
    const chosen = sheet.fields
      ? sheet.fields.map((name) => {
          const f = scalars.find((s) => s.name === name);
          if (!f) throw new Error(`${sheet.model}.${name} is not a column`);
          return f;
        })
      : scalars.filter((f) => f.name !== 'companyId');
    return chosen.map((f) => {
      const dateOnly = f.type === 'DateTime' && f.nativeType?.[0] === 'Date';
      // Instants are written as UTC date-times; the header says so (a calendar date carries no zone).
      const utc = f.type === 'DateTime' && !dateOnly;
      return {
        header: `${humanize(f.name)}${utc ? ' (UTC)' : ''}`,
        type: f.type,
        dateOnly,
        isList: f.isList,
        value: (row: Record<string, unknown>) => row[f.name],
      };
    });
  }
}
