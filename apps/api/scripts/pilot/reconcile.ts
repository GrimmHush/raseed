import { existsSync } from 'node:fs';
import path from 'node:path';
import { Decimal, dec } from '@raseed/shared';
import { z } from 'zod';
import { codeField } from '../../src/imports/pipeline/ledger-import';
import { PrismaService } from '../../src/prisma/prisma.service';
import { systemTenantContext } from '../../src/tenancy/tenant-context';
import { safeTrace } from '../../src/common/errors/safe-error';
import { logToStderr } from '../privacy-user-export';
import { assertLocalSeedDatabase } from '../seed-guard';
import { readLog } from './convert';
import { show, type Raw } from './read';

/**
 * M17 Task 15 (audit 11l): reconcile a loaded pilot company against the customer's original workbook. READ-ONLY: it
 * never writes. Per item (by code) it compares the quantity and the value the app holds (`item_balances`, all projects
 * combined, the figures the consolidated Stock on hand report prints) with the totals the original consolidated
 * transactions log gives, and exits 1 on any difference.
 *
 *   pnpm --filter @raseed/api pilot:reconcile --company <companyId> [--source out/pilot-original]
 *
 * The workbook's totals replay the log the way the app values stock: rows in date order (sheet order within a day), a
 * Qty In adds quantity at its Unit Price (a blank price adds quantity at no value, as an unpriced receipt is held), a
 * Qty Out takes quantity at the running average cost. Quantities must match exactly; values within VALUE_TOLERANCE
 * (rounding of the stored average cost). Output is item codes and figures only: no names, no people.
 *
 * Refuses a database that is not a local one (the seed guard, `DATABASE_URL` must name localhost raseed_dev or
 * raseed_test): the pilot data is loaded locally, and this tool is not packaged into the image.
 */

export const DEFAULT_SOURCE = 'out/pilot-original';
/** A value differs when the two figures are further apart than this (the stored average cost is rounded). */
export const VALUE_TOLERANCE = dec('0.01');

export const USAGE = 'usage: pilot:reconcile --company <companyId> [--source <dir, default out/pilot-original>]';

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
  /** Items compared (the union of both sides, zero-stock items on one side only are not differences). */
  items: number;
  differences: Difference[];
  /** Log rows the totals could not use (no readable quantity, a bad code). */
  skippedRows: number;
}

const ZERO: Totals = { qty: '0', value: '0' };

function num(v: Raw | undefined): Decimal | null {
  let x: unknown = v;
  if (x !== null && typeof x === 'object' && 'result' in x) x = (x as { result: unknown }).result;
  if (typeof x === 'number' && Number.isFinite(x)) return dec(String(x));
  if (typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x.trim())) return dec(x.trim());
  return null;
}

/** The totals the original log gives, per normalised item code. */
export async function workbookTotals(sourceDir: string): Promise<{ totals: Map<string, Totals>; skippedRows: number }> {
  const { rows } = await readLog(sourceDir, 'CONSOLIDATED', null);
  let skippedRows = 0;
  const lines = rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => show(a.r['date']).localeCompare(show(b.r['date'])) || a.i - b.i);
  const state = new Map<string, { qty: Decimal; value: Decimal }>();
  for (const { r } of lines) {
    const code = codeField.safeParse(String(r['itemCode'] ?? ''));
    const qty = num(r['qty']);
    if (!code.success || qty === null || (r['type'] !== 'RECEIPT' && r['type'] !== 'ISSUE')) {
      skippedRows++;
      continue;
    }
    const s = state.get(code.data) ?? { qty: dec(0), value: dec(0) };
    if (r['type'] === 'RECEIPT') {
      s.value = s.value.plus(qty.times(num(r['unitPrice']) ?? dec(0)));
      s.qty = s.qty.plus(qty);
    } else {
      const avg = s.qty.gt(0) ? s.value.div(s.qty) : dec(0);
      s.value = s.value.minus(qty.times(avg));
      s.qty = s.qty.minus(qty);
    }
    state.set(code.data, s);
  }
  return { totals: new Map([...state].map(([k, s]) => [k, { qty: s.qty.toString(), value: s.value.toString() }])), skippedRows };
}

/** Compares the two sides item by item; an item absent from a side counts as zero stock there. */
export function compareTotals(workbook: TotalsByCode, loaded: TotalsByCode, skippedRows = 0): Reconciliation {
  const codes = [...new Set([...workbook.keys(), ...loaded.keys()])].sort();
  const differences: Difference[] = [];
  for (const code of codes) {
    const w = workbook.get(code) ?? null;
    const l = loaded.get(code) ?? null;
    const a = w ?? ZERO;
    const b = l ?? ZERO;
    if (!dec(a.qty).equals(b.qty) || dec(a.value).minus(b.value).abs().gt(VALUE_TOLERANCE)) differences.push({ code, workbook: w, loaded: l });
  }
  return { items: codes.length, differences, skippedRows };
}

export async function reconcile(sourceDir: string, readLoaded: () => Promise<TotalsByCode>): Promise<Reconciliation> {
  const { totals, skippedRows } = await workbookTotals(sourceDir);
  return compareTotals(totals, await readLoaded(), skippedRows);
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
  const lines = [`${r.items} item(s) compared, ${r.skippedRows} log row(s) unusable`];
  for (const d of r.differences) lines.push(`difference ${d.code}: workbook ${show2(d.workbook)}; loaded ${show2(d.loaded)}`);
  lines.push(r.differences.length === 0 ? 'RECONCILED: no differences' : `${r.differences.length} item(s) differ`);
  return lines.join('\n');
}

export function parseArgs(argv: string[]): { kind: 'help' } | { kind: 'run'; companyId: string; source: string } {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return { kind: 'help' };
  let company: string | null = null;
  let source: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--company' && company === null && argv[i + 1] !== undefined) company = argv[++i]!;
    else if (arg === '--source' && source === null && argv[i + 1] !== undefined) source = argv[++i]!;
    else throw new Error(USAGE);
  }
  if (company === null) throw new Error(USAGE);
  const id = z.string().uuid().safeParse(company.trim());
  if (!id.success) throw new Error('invalid input: the company id must be a uuid');
  return { kind: 'run', companyId: id.data.toLowerCase(), source: source ?? DEFAULT_SOURCE };
}

function repoRoot(from: string): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(from);
  }
}

async function main(): Promise<void> {
  const command = parseArgs(process.argv.slice(2));
  if (command.kind === 'help') {
    console.log(USAGE);
    return;
  }
  assertLocalSeedDatabase(process.env, ['DATABASE_URL']); // before any connection is opened
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit();
    const result = await reconcile(path.resolve(repoRoot(process.cwd()), command.source), loadedTotals(prisma, command.companyId));
    console.log(formatReconciliation(result));
    if (result.differences.length > 0) process.exitCode = 1;
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
