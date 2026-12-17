import { existsSync } from 'node:fs';
import path from 'node:path';
import { Decimal, IMPORT_TEMPLATES, dayInZone, dec } from '@raseed/shared';
import { z } from 'zod';
import { previewRow } from '../../src/imports/pipeline/ledger-import';
import { judgeMovementRow, type MovementRowEnv } from '../../src/imports/pipeline/movements.pipeline';
import { loadWorkbook, mapSheet } from '../../src/imports/workbook/read-workbook';
import { PrismaService } from '../../src/prisma/prisma.service';
import { systemTenantContext } from '../../src/tenancy/tenant-context';
import { safeTrace } from '../../src/common/errors/safe-error';
import { logToStderr } from '../privacy-user-export';
import { assertLocalSeedDatabase } from '../seed-guard';
import { replay, type LedgerMovement } from '../../src/valuation/replay';
import { migrate, openPilot, type PilotSheets } from './index';
import { catalogOf, PILOT_TIMEZONE } from './judge';
import { cellsOf, templateWorkbook } from './read';

/**
 * M17 Task 15 (audit 11l): reconcile a loaded pilot company against the customer's original workbooks. READ-ONLY: it
 * never writes. Per item code it compares the quantity and value the app holds (`item_balances`, every project summed)
 * with the totals the pilot loader would leave from the original workbooks, and exits 1 on any difference.
 *
 *   pnpm --filter @raseed/api pilot:reconcile --company <companyId> [--source out/pilot-original] [--mappings out/pilot-original/mappings]
 *
 * The workbook side is the loader's own pipeline, not a second valuation (see `workbookTotals`). Figures are compared
 * exactly. Output is item codes and figures only: no names, no people.
 *
 * Refuses a database that is not a local one (the seed guard: `DATABASE_URL` must name localhost raseed_dev or
 * raseed_test) before it connects; the tool is not packaged into the image.
 */

export const DEFAULT_SOURCE = 'out/pilot-original';
/** The client-confirmed mapping files live next to the originals they correct (D-163). */
export const DEFAULT_MAPPINGS = 'out/pilot-original/mappings';

export const USAGE = 'usage: pilot:reconcile --company <companyId> [--source <dir, default out/pilot-original>] [--mappings <dir, default out/pilot-original/mappings>]';

export interface Totals {
  qty: string;
  value: string;
}
/** Item code to its totals. */
export type TotalsByCode = ReadonlyMap<string, Totals>;

export interface Difference {
  code: string;
  /** null: the side holds no such item. */
  workbook: Totals | null;
  loaded: Totals | null;
}

export interface Reconciliation {
  /** Items compared (the union of both sides). */
  items: number;
  differences: Difference[];
  /** Template rows (items and movements) the loader's judgement excludes for an ERROR: not in the workbook's totals, as they are not loaded. */
  excluded: number;
}

const ZERO: Totals = { qty: '0', value: '0' };

/**
 * The totals the loader would leave, with no database: the pilot migration's own reading, corrections and judgement
 * (`migrate`: the M7-b fills and exclusions, the M7-c date corrections, the OSTREA-from-site / SYMPHONY and PAVO-from-log
 * split of `openPilot`), then each kept row through the import's own row judgement and `previewRow`, and the engine's own
 * `replay` per (project, item) ledger. The ledgers' qty and value are then summed per item code. Transfers are NOT
 * included: the pilot load never imports them (they are a register and a mapping proposal, M7-e).
 */
export async function workbookTotals(sheets: PilotSheets, asOf: Date): Promise<{ totals: Map<string, Totals>; excluded: number }> {
  const result = await migrate(sheets, asOf);
  const catalog = catalogOf(result.items.kept);
  const excluded = [result.items.judged, ...result.logs.map((l) => l.judged)].reduce((n, js) => n + js.filter((j) => j.errors.length > 0).length, 0);

  const ledgers = new Map<string, { code: string; rows: LedgerMovement[] }>();
  for (const log of result.logs) {
    const book = await loadWorkbook(await templateWorkbook('MOVEMENTS', cellsOf(log.kept)));
    const read = mapSheet(book, IMPORT_TEMPLATES['MOVEMENTS'], []);
    const env: MovementRowEnv = {
      projectId: '00000000-0000-4000-8000-000000000000',
      date1904: read.date1904,
      today: dayInZone(asOf, PILOT_TIMEZONE),
      timezone: PILOT_TIMEZONE,
      defs: [],
      lists: { BLOCK: [], FLOOR: [], ELEMENT: [] },
      itemByCode: catalog,
    };
    read.rows.forEach((parsed, index) => {
      const { accepted } = judgeMovementRow(parsed, index, env);
      if (!accepted) throw new Error(`${log.project}: a kept row was refused on reconciling (template row ${parsed.row})`);
      const key = `${log.project}|${accepted.code}`;
      const ledger = ledgers.get(key) ?? { code: accepted.code, rows: [] };
      ledger.rows.push(previewRow(accepted.row, accepted.movement, accepted.occurredAt));
      ledgers.set(key, ledger);
    });
  }

  const sums = new Map<string, { qty: Decimal; value: Decimal }>();
  for (const { code, rows } of ledgers.values()) {
    const end = replay(rows);
    const s = sums.get(code) ?? { qty: dec(0), value: dec(0) };
    s.qty = s.qty.plus(end.qty);
    s.value = s.value.plus(end.value);
    sums.set(code, s);
  }
  return { totals: new Map([...sums].map(([k, s]) => [k, { qty: s.qty.toString(), value: s.value.toString() }])), excluded };
}

/** Compares the two sides item by item, exactly; an item absent from a side counts as zero stock there. */
export function compareTotals(workbook: TotalsByCode, loaded: TotalsByCode, excluded = 0): Reconciliation {
  const codes = [...new Set([...workbook.keys(), ...loaded.keys()])].sort();
  const differences: Difference[] = [];
  for (const code of codes) {
    const w = workbook.get(code) ?? null;
    const l = loaded.get(code) ?? null;
    const a = w ?? ZERO;
    const b = l ?? ZERO;
    if (!dec(a.qty).equals(b.qty) || !dec(a.value).equals(b.value)) differences.push({ code, workbook: w, loaded: l });
  }
  return { items: codes.length, differences, excluded };
}

export async function reconcile(sheets: PilotSheets, asOf: Date, readLoaded: () => Promise<TotalsByCode>): Promise<Reconciliation> {
  const { totals, excluded } = await workbookTotals(sheets, asOf);
  return compareTotals(totals, await readLoaded(), excluded);
}

/** What the app holds: `item_balances` per item code, every project combined. Reads only, inside the company's tenant context. */
export function loadedTotals(prisma: PrismaService, companyId: string): () => Promise<TotalsByCode> {
  return () =>
    prisma.runInTenant(systemTenantContext(companyId), async (db) => {
      const company = await db.company.findFirst({ where: { id: companyId }, select: { id: true } });
      if (!company) throw new Error(`refusing: no company ${companyId}`);
      const balances = await db.itemBalance.findMany({ select: { qty: true, value: true, item: { select: { code: true } } } });
      const sums = new Map<string, { qty: Decimal; value: Decimal }>();
      for (const b of balances) {
        const s = sums.get(b.item.code) ?? { qty: dec(0), value: dec(0) };
        s.qty = s.qty.plus(b.qty.toString());
        s.value = s.value.plus(b.value.toString());
        sums.set(b.item.code, s);
      }
      return new Map([...sums].map(([k, s]) => [k, { qty: s.qty.toString(), value: s.value.toString() }]));
    });
}

const show2 = (t: Totals | null) => (t ? `qty ${t.qty} value ${t.value}` : 'none');

export function formatReconciliation(r: Reconciliation): string {
  const lines = [
    'Scope: item quantity and value from the loaded movements. Transfers (the inter-site register) are out of scope: the pilot load never imports them.',
    `${r.items} item(s) compared; ${r.excluded} template row(s) excluded by the loader's judgement (not in the workbook totals, as they are not loaded)`,
  ];
  for (const d of r.differences) lines.push(`difference ${d.code}: workbook ${show2(d.workbook)}; loaded ${show2(d.loaded)}`);
  lines.push(
    r.differences.length === 0
      ? `RECONCILED: no differences (${r.excluded} row(s) excluded)`
      : `${r.differences.length} item(s) differ (${r.excluded} row(s) excluded)`,
  );
  return lines.join('\n');
}

export type Command = { kind: 'help' } | { kind: 'run'; companyId: string; source: string; mappings: string };

export function parseArgs(argv: string[]): Command {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { kind: 'help' };
  let company: string | null = null;
  let source: string | null = null;
  let mappings: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--company' && company === null && argv[i + 1] !== undefined) company = argv[++i]!;
    else if (arg === '--source' && source === null && argv[i + 1] !== undefined) source = argv[++i]!;
    else if (arg === '--mappings' && mappings === null && argv[i + 1] !== undefined) mappings = argv[++i]!;
    else throw new Error(USAGE);
  }
  if (company === null) throw new Error(USAGE);
  const id = z.string().uuid().safeParse(company.trim());
  if (!id.success) throw new Error('invalid input: the company id must be a uuid');
  return { kind: 'run', companyId: id.data.toLowerCase(), source: source ?? DEFAULT_SOURCE, mappings: mappings ?? DEFAULT_MAPPINGS };
}

function repoRoot(from: string): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(from);
  }
}

/** The database a run opens, injectable so a test can prove the guard comes first. */
export interface Deps {
  makePrisma: () => PrismaService;
  print: (line: string) => void;
}

/** Runs the command and returns the process exit code (1 on any difference). */
export async function main(argv: string[], env: NodeJS.ProcessEnv, deps: Deps): Promise<number> {
  const command = parseArgs(argv);
  if (command.kind === 'help') {
    deps.print(USAGE);
    return 0;
  }
  assertLocalSeedDatabase(env, ['DATABASE_URL']); // before any connection is opened
  const root = repoRoot(process.cwd());
  const asOf = new Date();
  const sheets = await openPilot(path.resolve(root, command.source), path.resolve(root, command.mappings));
  const prisma = deps.makePrisma();
  try {
    await prisma.onModuleInit();
    const result = await reconcile(sheets, asOf, loadedTotals(prisma, command.companyId));
    deps.print(formatReconciliation(result));
    return result.differences.length > 0 ? 1 : 0;
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  logToStderr();
  main(process.argv.slice(2), process.env, { makePrisma: () => new PrismaService(), print: (l) => console.log(l) }).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
      process.exit(1);
    },
  );
}
