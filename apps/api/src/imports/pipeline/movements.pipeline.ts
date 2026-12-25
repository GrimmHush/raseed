import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { ZodTypeAny } from 'zod';
import {
  CustomFieldEntity,
  dayInZone,
  IMPORT_TEMPLATES,
  ImportIssueCode,
  ImportKind,
  MOVEMENT_IMPORT_TYPE_LABELS,
  MovementDirection,
  MovementImportType,
  movementInputByType,
  ProjectListKind,
  ReturnReason,
  zonedDayBounds,
  type FieldDefinitionDto,
  type ImportColumn,
  type ImportIssue,
  type MovementImportTypeValue,
  type MovementTypeValue,
} from '@raseed/shared';
import { ItemsService } from '../../catalog/items.service';
import { CustomFieldsService } from '../../custom-fields/custom-fields.service';
import { MovementsService, type EntryInput, type ImportedMovement } from '../../movements/movements.service';
import { matchTag, ProjectListsService, type TagLists } from '../../project-lists/project-lists.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ValuationService, type LedgerKey } from '../../valuation/valuation.service';
import { codeField, daysOf, distinctKeys, itemCodesOf, lockFileLedgers, negativeIssues, writeImportedLedgers, type AcceptedRow } from './ledger-import';
import { ImportPipelineRegistry } from './registry';
import { cellText, issue, readCustomFields, readRow, swappedCustomDateIssues, swappedDateIssues, zodIssues, type CellValue } from './row-schema';
import type { ImportDays, ImportPipeline, ParsedRow, PipelineContext } from './types';

const COLUMNS = IMPORT_TEMPLATES.MOVEMENTS.columns;
const ITEM_CODE_COLUMN = COLUMNS.find((c) => c.key === 'itemCode')!;
/** Stands in for an unknown item so the row's other columns are still judged by the schema. */
const NO_ITEM = '00000000-0000-4000-8000-000000000000';

/**
 * The columns each type stores beyond date, type, itemCode and qty (D-041), as its create schema
 * and `entryFor` take them. A value in any other column is NOT_FOR_TYPE (WARNING): ignored, and said so.
 * ADJUSTMENT_OUT names `unitPrice` so that `createAdjustmentSchema` itself refuses a cost on an OUT.
 */
const USES: Record<MovementImportTypeValue, readonly string[]> = {
  RECEIPT: ['unitPrice', 'supplier', 'docNo', 'expiryDate'],
  ISSUE: ['block', 'floor', 'apartment', 'element', 'supervisor'],
  RETURN_FROM_SITE: ['returnReason', 'note'],
  RETURN_TO_SUPPLIER: ['returnReason', 'note', 'supplier', 'docNo'],
  ADJUSTMENT_IN: ['note', 'unitPrice'],
  ADJUSTMENT_OUT: ['note', 'unitPrice'],
};
const BASE_COLUMNS = new Set(['date', 'type', 'itemCode', 'qty']);
/** `insertMovement`'s inactive-item refusal applies to inbound rows only (A4). */
const INBOUND = new Set<MovementImportTypeValue>(['RECEIPT', 'RETURN_FROM_SITE', 'ADJUSTMENT_IN']);
/** D-035 via D-041: custom fields belong to RECEIPT and ISSUE rows. */
const WITH_CUSTOM = new Set<MovementImportTypeValue>(['RECEIPT', 'ISSUE']);
const ISSUE_TAGS = [
  ['block', ProjectListKind.BLOCK],
  ['floor', ProjectListKind.FLOOR],
  ['element', ProjectListKind.ELEMENT],
] as const;

const fold = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const text = (v: CellValue | undefined): string | undefined => (v === undefined ? undefined : String(v));

/** The template columns a row of `type` stores: the base columns, plus the type's own (none when the type is unreadable). */
export function storedColumns(type: MovementImportTypeValue | null): ImportColumn[] {
  const uses = new Set<string>(type === null ? [] : USES[type]);
  return COLUMNS.filter((c) => BASE_COLUMNS.has(c.key) || uses.has(c.key));
}

/** A type cell: the code, or its en or ar label (MOVEMENT_IMPORT_TYPE_LABELS), case-insensitive. */
export function matchMovementType(value: string): MovementImportTypeValue | null {
  const t = fold(value);
  for (const [code, labels] of Object.entries(MOVEMENT_IMPORT_TYPE_LABELS) as [MovementImportTypeValue, { en: string; ar: string }][]) {
    if ([code, labels.en, labels.ar].some((name) => fold(name) === t)) return code;
  }
  return null;
}

/** A return reason cell: one of the codes, case-insensitive; anything else is passed on for the schema to refuse. */
function matchReturnReason(value: string): string {
  return Object.values(ReturnReason).find((r) => r.toLowerCase() === fold(value)) ?? value;
}

/** The template column a movement create schema's path names. */
export function movementColumn(path: PropertyKey[]): string | null {
  const head = path[0];
  switch (head) {
    case 'occurredAt':
      return 'date';
    case 'itemId':
      return 'itemCode';
    case 'projectId':
      return null;
    case 'unitCost':
      return 'unitPrice';
    case 'reason':
    case 'returnNote':
      return 'note';
    case 'direction':
      return 'type';
    case 'customFields':
      return typeof path[1] === 'string' ? path[1] : null;
    default:
      return typeof head === 'string' ? head : null;
  }
}

const isBlank = (cell: ParsedRow['cells'][string] | undefined) => cell == null || (cell.t === 's' && cell.v.trim() === '');

interface MovementsPlan {
  keys: LedgerKey[];
  rows: ImportedMovement[];
  pricePending: number;
}

/**
 * D-041 MOVEMENTS, for the project chosen at upload. Each row becomes its type's
 * `movementInputByType` input and is parsed with it (ADJUSTMENT_IN / ADJUSTMENT_OUT are ADJUSTMENT
 * with that direction). The import adds:
 * - the type by code or en/ar label; transfers are not importable (INVALID_VALUE on type);
 * - `occurredAt` = the company day's start + N ms, N the row's 1-based position among the file's
 *   data rows (D-043); a day after the company's today is DATE_IN_FUTURE;
 * - the item by code (UNKNOWN_ITEM), refused when inactive on an inbound row (ITEM_INACTIVE, A4);
 * - an ISSUE's block, floor and element through `matchTag` (TAG_NOT_IN_LIST), as `normaliseIssueTags`;
 * - MOVEMENT custom fields on RECEIPT and ISSUE rows (`readCustomFields`, create mode), a DATE field's
 *   Excel Date cell under the swapped-date rule too (`swappedCustomDateIssues`, Ruling F-9);
 * - `note` as the adjustment reason or the return note; a return names no source issue (D-019's average);
 * - NOT_FOR_TYPE (WARNING) for a value in a column the type does not store, custom ones included;
 * - A3's NEGATIVE_BALANCE warnings (`addedNegatives`), over the rows with no error, against the
 *   stored ledgers read in one query.
 * At commit `lockLedgers` (below) has locked every ledger the file names before this runs again.
 */
@Injectable()
export class MovementsImportPipeline implements ImportPipeline, OnModuleInit {
  readonly kind = ImportKind.MOVEMENTS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ImportPipelineRegistry,
    private readonly items: ItemsService,
    private readonly lists: ProjectListsService,
    private readonly customFields: CustomFieldsService,
    private readonly movements: MovementsService,
    private readonly valuation: ValuationService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** D-043 step 1, at commit: every ledger the file names, in one `lockLedgers` call (`lockFileLedgers`). */
  async lockLedgers(rows: ParsedRow[], ctx: PipelineContext): Promise<ReadonlySet<string>> {
    const projectId = ctx.projectId;
    if (projectId === null) throw new Error('MOVEMENTS needs a project');
    return lockFileLedgers(this.items, this.valuation, projectId, itemCodesOf(rows, ITEM_CODE_COLUMN, ctx));
  }

  async validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: MovementsPlan; days?: ImportDays }> {
    const projectId = ctx.projectId;
    if (projectId === null) throw new Error('MOVEMENTS needs a project');

    const [{ timezone }, defs, lists, found] = await Promise.all([
      this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } }),
      this.customFields.listActive(CustomFieldEntity.MOVEMENT),
      this.lists.loadTagLists(projectId),
      this.items.findByCodes(itemCodesOf(rows, ITEM_CODE_COLUMN, ctx)),
    ]);
    const today = dayInZone(new Date(), timezone);
    const itemByCode = new Map(found.map((i) => [i.code, i]));

    const env: MovementRowEnv = { projectId, date1904: ctx.date1904, lockedItemIds: ctx.lockedItemIds, today, timezone, defs, lists, itemByCode };
    const issues: ImportIssue[] = [];
    const accepted: AcceptedRow[] = [];
    rows.forEach((parsed, index) => {
      const judged = judgeMovementRow(parsed, index, env);
      issues.push(...judged.issues);
      if (judged.accepted) accepted.push(judged.accepted);
    });

    // A3: the added negative positions of every touched ledger, the stored rows read in one query.
    const keys = distinctKeys(accepted.map((a) => ({ projectId, itemId: a.movement.entry.input.itemId })));
    issues.push(...negativeIssues(keys, await this.valuation.readLedgers(keys), accepted, timezone));

    const planned = accepted.map((a) => a.movement);
    return {
      issues,
      days: daysOf(accepted),
      plan: {
        keys,
        rows: planned,
        pricePending: planned.filter((m) => m.entry.type === 'RECEIPT' && m.entry.input.unitPrice === undefined).length,
      },
    };
  }

  async commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>> {
    const { keys, rows, pricePending } = plan as MovementsPlan;
    const movements = await writeImportedLedgers(this.movements, this.valuation, { keys, rows }, { acceptNegative: ctx.acceptNegative, jobId: ctx.jobId });
    return { movements, pricePending };
  }
}

/** What `judgeMovementRow` needs beyond the row: the reads `validate` makes once per file. */
export interface MovementRowEnv {
  projectId: string;
  date1904: boolean;
  /** At commit only (D-043): the item ids whose ledgers are locked. */
  lockedItemIds?: ReadonlySet<string>;
  /** The company's today, `YYYY-MM-DD` in `timezone`. */
  today: string;
  timezone: string;
  defs: readonly FieldDefinitionDto[];
  lists: TagLists;
  itemByCode: ReadonlyMap<string, { id: string; code: string; active: boolean }>;
}

/**
 * One MOVEMENTS row under every rule `MovementsImportPipeline.validate` applies to a row on its own
 * (everything but A3's negative warnings, which need the whole file and the stored ledgers). Pure:
 * the reads it needs come in `env`. `index` is the row's 0-based position among the file's data rows
 * (D-043). `accepted` is set only when the row has no ERROR.
 */
export function judgeMovementRow(parsed: ParsedRow, index: number, env: MovementRowEnv): { issues: ImportIssue[]; accepted?: AcceptedRow } {
  const { projectId, today, timezone, defs, lists, itemByCode } = env;
  const { values, issues: cellIssues, failed } = readRow(parsed, COLUMNS, env);
  const rowIssues: ImportIssue[] = [...cellIssues];
  const at = (column: string | null, code: (typeof ImportIssueCode)[keyof typeof ImportIssueCode], extra: Parameters<typeof issue>[3] = {}) =>
    rowIssues.push(issue(parsed.row, column, code, extra));

  let type: MovementImportTypeValue | null = null;
  if (!failed.has('type') && values['type'] !== undefined) {
    type = matchMovementType(String(values['type']));
    if (type === null) {
      at('type', ImportIssueCode.INVALID_VALUE, { value: String(values['type']), detail: { allowed: Object.values(MovementImportType) } });
      failed.add('type');
    }
  }

  // Ruling T8-b, T8-d: a Date cell that may hold day and month swapped is read as stored and reported,
  // in the columns this row's type stores (an unstored expiry is NOT_FOR_TYPE already). Before the
  // future check, so a future day's other reading is named too.
  rowIssues.push(...swappedDateIssues(parsed, storedColumns(type), failed));

  // D-043: the company day's start plus the row's position, so the file's order within a day survives.
  let day: string | undefined;
  let occurredAt: Date | undefined;
  if (!failed.has('date') && values['date'] !== undefined) {
    day = String(values['date']);
    if (day > today) {
      at('date', ImportIssueCode.DATE_IN_FUTURE, { value: cellText(parsed.cells['date'] ?? null), detail: { today } });
      failed.add('date');
    } else {
      occurredAt = new Date(zonedDayBounds(day, timezone).start.getTime() + index + 1);
    }
  }

  let item: { id: string; code: string; active: boolean } | undefined;
  if (!failed.has('itemCode') && values['itemCode'] !== undefined) {
    const code = codeField.safeParse(text(values['itemCode']));
    item = code.success ? itemByCode.get(code.data) : undefined;
    if (item === undefined) at('itemCode', ImportIssueCode.UNKNOWN_ITEM, { value: text(values['itemCode']) });
    else if (env.lockedItemIds && !env.lockedItemIds.has(item.id)) {
      // Created between the lock and this read: its ledger is not locked, so nothing may be planned on it.
      throw new Error(`MOVEMENTS commit: ledger of item ${item.id} is not locked`);
    }
  }

  if (type === null) return { issues: rowIssues };

  if (item && !item.active && INBOUND.has(type)) at('itemCode', ImportIssueCode.ITEM_INACTIVE, { value: item.code });

  // A value the type does not store is reported, never dropped in silence (section 14).
  const uses = new Set(USES[type]);
  for (const c of COLUMNS) {
    if (BASE_COLUMNS.has(c.key) || uses.has(c.key) || failed.has(c.key) || isBlank(parsed.cells[c.key])) continue;
    at(c.key, ImportIssueCode.NOT_FOR_TYPE, { severity: 'WARNING', value: cellText(parsed.cells[c.key] ?? null), detail: { type } });
  }
  let customValues: Record<string, unknown> | null = null;
  if (WITH_CUSTOM.has(type)) {
    const custom = readCustomFields(parsed, defs, env);
    rowIssues.push(...custom.issues);
    // Ruling F-9: a DATE field's Excel Date cell may hold day and month swapped, as the date columns may.
    rowIssues.push(...swappedCustomDateIssues(parsed, defs, new Set(custom.issues.map((i) => i.column ?? ''))));
    customValues = custom.values;
  } else {
    for (const [key, cell] of Object.entries(parsed.custom)) {
      if (isBlank(cell)) continue;
      at(key, ImportIssueCode.NOT_FOR_TYPE, { severity: 'WARNING', value: cellText(cell), detail: { type } });
    }
  }

  // An ISSUE's tags through the project lists' one rule (D-025): the listed spelling is stored.
  const tags: Partial<Record<'block' | 'floor' | 'element', string>> = {};
  if (type === MovementImportType.ISSUE) {
    for (const [field, kind] of ISSUE_TAGS) {
      const value = text(values[field]);
      if (value === undefined) continue;
      const match = matchTag(lists[kind], value);
      if (match === null) {
        at(field, ImportIssueCode.TAG_NOT_IN_LIST, { value, detail: { list: kind } });
        failed.add(field);
      } else tags[field] = match;
    }
  }

  const base = { projectId, itemId: item?.id ?? NO_ITEM, qty: values['qty'], occurredAt: occurredAt?.toISOString() };
  const returnReason = values['returnReason'] === undefined ? undefined : matchReturnReason(String(values['returnReason']));
  const customFields = (customValues as Record<string, string> | null) ?? undefined;
  const { schemaType, raw } = rawInput(type, base, values, tags, returnReason, customFields);
  const result = (movementInputByType[schemaType] as ZodTypeAny).safeParse(raw);
  if (!result.success) rowIssues.push(...zodIssues(parsed.row, result.error, { columnOf: movementColumn, skip: failed, values }));

  if (result.success && item && day && occurredAt && rowIssues.every((i) => i.severity !== 'ERROR')) {
    // The stored custom values are the validated ones, as `normaliseEntry` stores them.
    const data = result.data as object;
    const entry = { type: schemaType, input: WITH_CUSTOM.has(type) ? { ...data, customFields: customValues ?? undefined } : data } as EntryInput;
    return { issues: rowIssues, accepted: { row: parsed.row, code: item.code, day, occurredAt, movement: { id: randomUUID(), entry } } };
  }
  return { issues: rowIssues };
}

/** A row's cells as its type's create schema input (D-041). */
function rawInput(
  type: MovementImportTypeValue,
  base: Record<string, unknown>,
  values: Record<string, CellValue | undefined>,
  tags: Partial<Record<'block' | 'floor' | 'element', string>>,
  returnReason: string | undefined,
  customFields: Record<string, string> | undefined,
): { schemaType: Exclude<MovementTypeValue, 'TRANSFER_OUT' | 'TRANSFER_IN' | 'VOID' | 'OPENING_BALANCE'>; raw: Record<string, unknown> } {
  switch (type) {
    case MovementImportType.RECEIPT:
      return {
        schemaType: 'RECEIPT',
        raw: { ...base, unitPrice: values['unitPrice'], supplier: text(values['supplier']), docNo: text(values['docNo']), expiryDate: text(values['expiryDate']), customFields },
      };
    case MovementImportType.ISSUE:
      return {
        schemaType: 'ISSUE',
        raw: { ...base, block: tags.block, floor: tags.floor, apartment: text(values['apartment']), element: tags.element, supervisor: text(values['supervisor']), customFields },
      };
    case MovementImportType.RETURN_FROM_SITE:
      return { schemaType: 'RETURN_FROM_SITE', raw: { ...base, returnReason, returnNote: text(values['note']) } };
    case MovementImportType.RETURN_TO_SUPPLIER:
      return {
        schemaType: 'RETURN_TO_SUPPLIER',
        raw: { ...base, returnReason, returnNote: text(values['note']), supplier: text(values['supplier']), docNo: text(values['docNo']) },
      };
    case MovementImportType.ADJUSTMENT_IN:
    case MovementImportType.ADJUSTMENT_OUT:
      return {
        schemaType: 'ADJUSTMENT',
        raw: {
          ...base,
          direction: type === MovementImportType.ADJUSTMENT_IN ? MovementDirection.IN : MovementDirection.OUT,
          reason: text(values['note']),
          unitCost: values['unitPrice'],
        },
      };
  }
}
