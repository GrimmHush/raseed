import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type ExcelJS from 'exceljs';
import type { ImportKindValue } from '@raseed/shared';
import { codeField } from '../../src/imports/pipeline/ledger-import';
import {
  CONSOLIDATED_FILE,
  CONSOLIDATED_LOG_SHEET,
  DIRECTORY_SHEET,
  directoryRows,
  fillItems,
  fillMovements,
  INTERSITE_FILE,
  logRows,
  OSTREA_SITE_FILE,
  SITE_LOG_SHEET,
  type Change,
  type DirectoryRows,
  type LogStats,
  type SourceRef,
} from './convert';
import { catalogOf, judgeItems, judgeMovements, type Judged } from './judge';
import {
  DATE_CORRECTIONS_FILE,
  ELEMENT_MAPPING_FILE,
  proposeElements,
  proposeTransfers,
  readDateCorrections,
  readElementMapping,
  readTransferMapping,
  TRANSFER_MAPPING_FILE,
  type ElementProposal,
  type Refusal,
  type TransferProposal,
} from './mappings';
import { cellsOf, readBook, sheetOf, show, templateWorkbook, type SourcedRow } from './read';
import { elementProposalWorkbook, reportWorkbook, transferProposalWorkbook } from './report';
import { parseTransfers, type TransferBlock, type TransferRow } from './transfers';

/**
 * The repeatable pilot migration (HANDOVER section 14, Rulings M7-b to M7-f): the client's workbooks
 * into import-ready templates, a data quality report and two mapping proposals. `migrate` works on
 * sheets already open (the unit tests hand it small in-memory workbooks); `runMigration` opens the
 * files, runs it and writes everything under `outDir`.
 */

export interface MigrationSummary {
  /** `file` is the template's name inside `outDir`; `rows` its data rows. */
  templates: { kind: ImportKindValue; project: string | null; file: string; rows: number }[];
  /** The report's name inside `outDir`. */
  reportFile: string;
  /** Template rows left out because the import would give them an ERROR. */
  excluded: number;
  /** Rows of the report's Changes sheet. */
  changes: number;
}

export const OUTPUT = {
  items: 'items.xlsx',
  movements: (project: string) => `movements-${project}.xlsx`,
  report: 'data-quality-report.xlsx',
  elementProposal: 'element-mapping.proposed.xlsx',
  transferProposal: 'transfer-mapping.proposed.xlsx',
  summary: 'summary.json',
} as const;

export interface Sheet {
  ref: SourceRef;
  ws: ExcelJS.Worksheet;
}

export interface PilotSheets {
  directory: Sheet;
  /** One project each; `filter` is the Project Name the consolidated log is filtered by (null: the whole sheet). */
  logs: { project: string; sheet: Sheet; filter: string | null }[];
  intersite: Sheet | null;
  /** The client's confirmed files (first sheet of each), when present. */
  dateCorrections: ExcelJS.Worksheet | null;
  elementMapping: ExcelJS.Worksheet | null;
  transferMapping: ExcelJS.Worksheet | null;
}

export interface ItemsResult {
  ref: SourceRef;
  read: DirectoryRows;
  judged: Judged[];
  kept: SourcedRow[];
  changes: Change[];
}

export interface LogResult {
  project: string;
  ref: SourceRef;
  stats: LogStats;
  judged: Judged[];
  kept: SourcedRow[];
  changes: Change[];
}

export interface TransfersResult {
  ref: SourceRef;
  blocks: TransferBlock[];
  rows: (TransferRow & { code: string })[];
  changes: Change[];
}

export interface MigrationResult {
  items: ItemsResult;
  logs: LogResult[];
  transfers: TransfersResult | null;
  /** Every change, in report order: items, each log, the transfer register. */
  changes: Change[];
  refused: Refusal[];
  elements: (ElementProposal & { confirmed: string })[];
  transferProposal: TransferProposal[];
  /** The applied date-corrections.xlsx: source row id (`file|sheet|row`) -> confirmed day. A confirmed row is answered, whatever the day. */
  confirmedDates: ReadonlyMap<string, string>;
}

const kept = (judged: readonly Judged[]) => judged.filter((j) => j.errors.length === 0).map((j) => j.row);
const rowId = (ref: SourceRef, row: number) => `${ref.file}|${ref.sheet}|${row}`;

export async function migrate(sheets: PilotSheets, asOf: Date): Promise<MigrationResult> {
  const refused: Refusal[] = [];

  // Items: M7-b's fills, then the import's own judgement.
  const read = directoryRows(sheets.directory.ws);
  const filledItems = fillItems(read.rows, sheets.directory.ref);
  const itemsJudged = await judgeItems(filledItems.rows);
  const items: ItemsResult = { ref: sheets.directory.ref, read, judged: itemsJudged, kept: kept(itemsJudged), changes: filledItems.changes };
  // UNKNOWN_ITEM is judged against the catalog the items template would create.
  const catalog = catalogOf(items.kept);

  // Logs as read, so the confirmed files can be checked against what they name.
  const raws = sheets.logs.map((l) => ({ ...l, read: logRows(l.sheet.ws, l.filter) }));
  const elementValues: string[] = [];
  const knownRows = new Set<string>();
  for (const l of raws) {
    const seen = new Set<number>();
    for (const r of l.read.rows) {
      if (seen.has(r.sourceRow)) continue;
      seen.add(r.sourceRow);
      knownRows.add(rowId(l.sheet.ref, r.sourceRow));
      if (typeof r['element'] === 'string') elementValues.push(r['element']);
    }
  }
  const elements = sheets.elementMapping ? readElementMapping(sheets.elementMapping, new Set(elementValues)) : { map: new Map<string, string>(), refused: [] };
  const dates = sheets.dateCorrections ? readDateCorrections(sheets.dateCorrections, knownRows) : { map: new Map<string, string>(), refused: [] };
  refused.push(...dates.refused, ...elements.refused);

  const logs: LogResult[] = [];
  for (const l of raws) {
    const ref = l.sheet.ref;
    const dayOf = new Map<number, string>();
    for (const [id, day] of dates.map) {
      const prefix = `${ref.file}|${ref.sheet}|`;
      if (id.startsWith(prefix)) dayOf.set(Number(id.slice(prefix.length)), day);
    }
    const filled = fillMovements(l.read.rows, ref, { dates: dayOf, elements: elements.map });
    const judged = await judgeMovements(filled.rows, { catalog, asOf });
    logs.push({ project: l.project, ref, stats: l.read.stats, judged, kept: kept(judged), changes: filled.changes });
  }

  // The kept rows must validate on their own, as the upload of the written template will see them.
  const again = await judgeItems(items.kept);
  for (const l of logs) again.push(...(await judgeMovements(l.kept, { catalog, asOf })));
  const left = again.flatMap((j) => j.errors);
  if (left.length > 0) throw new Error(`kept rows still give ${left.length} errors, first: ${JSON.stringify(left[0])}`);

  // Transfers (M7-e): a register and a mapping proposal, not an import.
  let transfers: TransfersResult | null = null;
  let transferProposal: TransferProposal[] = [];
  if (sheets.intersite) {
    const parsed = parseTransfers(sheets.intersite.ws, sheets.intersite.ref);
    // The directory as the catalog will hold it: the code under the code rule, the name after the fills.
    const directory = items.kept.map((r) => ({ code: codeField.safeParse(show(r['code'])).data ?? show(r['code']), name: show(r['nameEn']) }));
    transferProposal = proposeTransfers(
      parsed.rows.map((r) => r.item),
      directory,
    );
    const mapping = sheets.transferMapping
      ? readTransferMapping(sheets.transferMapping, { codes: new Set(catalog.keys()), texts: new Set(transferProposal.map((p) => p.text)) })
      : { map: new Map<string, string>(), refused: [] };
    refused.push(...mapping.refused);
    transfers = { ref: sheets.intersite.ref, blocks: parsed.blocks, rows: parsed.rows.map((r) => ({ ...r, code: mapping.map.get(r.item.trim()) ?? '' })), changes: parsed.changes };
  }

  const proposals = proposeElements(elementValues).map((p) => ({ ...p, confirmed: elements.map.get(p.element) ?? '' }));
  return {
    items,
    logs,
    transfers,
    changes: [...items.changes, ...logs.flatMap((l) => l.changes), ...(transfers?.changes ?? [])],
    refused,
    elements: proposals,
    transferProposal,
    confirmedDates: dates.map,
  };
}

/** The first sheet of an optional confirmed file in `dir`, or null when the file is absent. */
async function optionalSheet(dir: string, file: string): Promise<ExcelJS.Worksheet | null> {
  const full = path.join(dir, file);
  if (!existsSync(full)) return null;
  const ws = (await readBook(full)).worksheets[0];
  return ws ?? null;
}

/** The pilot's sources as Ruling M7-f has them: OSTREA from the site workbook; SYMPHONY and PAVO from the consolidated log. */
export async function openPilot(sourceDir: string, mappingsDir: string): Promise<PilotSheets> {
  const consolidatedPath = path.join(sourceDir, CONSOLIDATED_FILE);
  const sitePath = path.join(sourceDir, OSTREA_SITE_FILE);
  const intersitePath = path.join(sourceDir, INTERSITE_FILE);
  const consolidated = await readBook(consolidatedPath);
  const site = await readBook(sitePath);
  const sheet = (wb: ExcelJS.Workbook, file: string, name: string): Sheet => ({ ref: { file, sheet: name }, ws: sheetOf(wb, name, file) });
  const consolidatedLog = sheet(consolidated, CONSOLIDATED_FILE, CONSOLIDATED_LOG_SHEET);
  let intersite: Sheet | null = null;
  if (existsSync(intersitePath)) {
    const ws = (await readBook(intersitePath)).worksheets[0]!;
    intersite = { ref: { file: INTERSITE_FILE, sheet: ws.name }, ws };
  }
  return {
    directory: sheet(consolidated, CONSOLIDATED_FILE, DIRECTORY_SHEET),
    logs: [
      { project: 'OSTREA', sheet: sheet(site, OSTREA_SITE_FILE, SITE_LOG_SHEET), filter: null },
      { project: 'SYMPHONY', sheet: consolidatedLog, filter: 'SYMPHONY' },
      { project: 'PAVO', sheet: consolidatedLog, filter: 'PAVO' },
    ],
    intersite,
    dateCorrections: await optionalSheet(mappingsDir, DATE_CORRECTIONS_FILE),
    elementMapping: await optionalSheet(mappingsDir, ELEMENT_MAPPING_FILE),
    transferMapping: await optionalSheet(mappingsDir, TRANSFER_MAPPING_FILE),
  };
}

export async function runMigration(opts: { sourceDir: string; mappingsDir: string; outDir: string; asOf: Date }): Promise<MigrationSummary> {
  const result = await migrate(await openPilot(opts.sourceDir, opts.mappingsDir), opts.asOf);
  await mkdir(opts.outDir, { recursive: true });
  const write = async (file: string, data: Buffer | string) => writeFile(path.join(opts.outDir, file), data);

  const templates: MigrationSummary['templates'] = [];
  await write(OUTPUT.items, await templateWorkbook('ITEMS', cellsOf(result.items.kept), opts.asOf));
  templates.push({ kind: 'ITEMS', project: null, file: OUTPUT.items, rows: result.items.kept.length });
  for (const l of result.logs) {
    await write(OUTPUT.movements(l.project), await templateWorkbook('MOVEMENTS', cellsOf(l.kept), opts.asOf));
    templates.push({ kind: 'MOVEMENTS', project: l.project, file: OUTPUT.movements(l.project), rows: l.kept.length });
  }
  await write(OUTPUT.report, await reportWorkbook(result, opts.asOf));
  await write(OUTPUT.elementProposal, await elementProposalWorkbook(result.elements, opts.asOf));
  await write(OUTPUT.transferProposal, await transferProposalWorkbook(result.transferProposal, opts.asOf));

  const summary: MigrationSummary = {
    templates,
    reportFile: OUTPUT.report,
    excluded: [result.items.judged, ...result.logs.map((l) => l.judged)].reduce((n, js) => n + js.filter((j) => j.errors.length > 0).length, 0),
    changes: result.changes.length,
  };
  await write(OUTPUT.summary, `${JSON.stringify(summary, null, 2)}\n`);
  return summary;
}
