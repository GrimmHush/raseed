import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  MONEY_DP,
  QTY_DP,
  UNIT_COST_DP,
  createCategorySchema,
  createIssueSchema,
  createItemSchema,
  createReceiptSchema,
  cancelTransferSchema,
  clientCommandId,
  decideEditRequestSchema,
  decimalString,
  dispatchTransferSchema,
  reasonText,
  returnDetailsSchema,
  startStockCountSchema,
  voidMovementSchema,
} from '@raseed/shared';
import type { ZodString, ZodType } from 'zod';

// Ties the shared validation layer to the migrated column types, in both
// dimensions that can disagree: numeric precision/scale, and text length. A
// column narrower than validation turns a value the API accepted into a 500
// (22001 / numeric overflow); a column wider is safe but is reported where it is
// not deliberate. The tables are enumerated from the catalog, so a column added
// or renamed by a later migration fails here until it is accounted for.
const TABLES = ['categories', 'items', 'movements', 'item_balances', 'transfers', 'transfer_lines', 'edit_requests', 'stock_counts', 'stock_count_lines'];

const DECIMAL_COLUMNS: { table: string; column: string; dp: number }[] = [
  { table: 'movements', column: 'qty', dp: QTY_DP },
  { table: 'movements', column: 'unitPrice', dp: UNIT_COST_DP },
  { table: 'movements', column: 'unitCost', dp: UNIT_COST_DP },
  { table: 'movements', column: 'sourceUnitCost', dp: UNIT_COST_DP },
  { table: 'movements', column: 'totalValue', dp: MONEY_DP },
  { table: 'item_balances', column: 'qty', dp: QTY_DP },
  { table: 'item_balances', column: 'avgCost', dp: UNIT_COST_DP },
  { table: 'item_balances', column: 'value', dp: MONEY_DP },
  { table: 'items', column: 'minQty', dp: QTY_DP },
  { table: 'items', column: 'm2PerBox', dp: QTY_DP },
  { table: 'transfer_lines', column: 'sentQty', dp: QTY_DP },
  { table: 'transfer_lines', column: 'receivedQty', dp: QTY_DP },
  { table: 'transfer_lines', column: 'unitCost', dp: UNIT_COST_DP },
  { table: 'stock_count_lines', column: 'countedQty', dp: QTY_DP },
];

/**
 * The max() of a string field, looking through optional / nullable / default / transform wrappers. Read through zod 4's
 * public introspection (`def.type`, `ZodString.maxLength`); throws rather than guess when it cannot descend.
 */
function maxLength(schema: ZodType): number {
  let node: ZodType = schema;
  for (;;) {
    const def = node.def as { type: string; innerType?: ZodType; in?: ZodType };
    if (def.type === 'string') {
      const max = (node as ZodString).maxLength;
      if (max === null) throw new Error('string field has no max()');
      return max;
    }
    // A transform is a pipe whose input is the string; optional, nullable and default wrap an innerType.
    const next = def.type === 'pipe' ? def.in : def.innerType;
    if (!next) throw new Error(`cannot find a string inside ${def.type}`);
    node = next;
  }
}
/** The object shape of a schema. zod 4's .refine() keeps the object, so only a pipe (a transform) is looked through. */
function shapeOf(schema: ZodType): Record<string, ZodType> {
  let node: ZodType = schema;
  for (;;) {
    const def = node.def as { type: string; in?: ZodType };
    if (def.type === 'object') return (node as unknown as { shape: Record<string, ZodType> }).shape;
    if (def.type !== 'pipe' || !def.in) throw new Error(`no object shape inside ${def.type}`);
    node = def.in;
  }
}
const item = shapeOf(createItemSchema);
const category = shapeOf(createCategorySchema);
const receipt = shapeOf(createReceiptSchema);
const issue = shapeOf(createIssueSchema);
const returns = shapeOf(returnDetailsSchema);
const dispatch = shapeOf(dispatchTransferSchema);

// exact: the column must equal the validator. Not exact: it may be wider (returnNote
// is deliberately wider than the 500 the validator allows).
const TEXT_COLUMNS: { table: string; column: string; schema: ZodType; exact: boolean }[] = [
  { table: 'categories', column: 'nameEn', schema: category.nameEn!, exact: true },
  { table: 'categories', column: 'nameAr', schema: category.nameAr!, exact: true },
  { table: 'items', column: 'code', schema: item.code!, exact: true },
  { table: 'items', column: 'nameEn', schema: item.nameEn!, exact: true },
  { table: 'items', column: 'nameAr', schema: item.nameAr!, exact: true },
  { table: 'items', column: 'unit', schema: item.unit!, exact: true },
  { table: 'items', column: 'dimensions', schema: item.dimensions!, exact: true },
  { table: 'items', column: 'imageUrl', schema: item.imageUrl!, exact: true },
  { table: 'items', column: 'notes', schema: item.notes!, exact: true },
  { table: 'movements', column: 'supplier', schema: receipt.supplier!, exact: true },
  { table: 'movements', column: 'docNo', schema: receipt.docNo!, exact: true },
  { table: 'movements', column: 'block', schema: issue.block!, exact: true },
  { table: 'movements', column: 'floor', schema: issue.floor!, exact: true },
  { table: 'movements', column: 'apartment', schema: issue.apartment!, exact: true },
  { table: 'movements', column: 'element', schema: issue.element!, exact: true },
  { table: 'movements', column: 'supervisor', schema: issue.supervisor!, exact: true },
  { table: 'movements', column: 'returnNote', schema: returns.returnNote!, exact: false },
  // M2. The void, adjustment, cancellation and edit-request reasons all share reasonText.
  { table: 'movements', column: 'reason', schema: voidMovementSchema.shape.reason, exact: true },
  { table: 'transfers', column: 'docNo', schema: dispatch.docNo!, exact: true },
  // Deliberately wider than the 500 dispatch accepts, like returnNote.
  { table: 'transfers', column: 'note', schema: dispatch.note!, exact: false },
  { table: 'transfers', column: 'cancelReason', schema: cancelTransferSchema.shape.reason, exact: true },
  { table: 'edit_requests', column: 'reason', schema: reasonText, exact: true },
  { table: 'edit_requests', column: 'decisionNote', schema: decideEditRequestSchema.shape.note, exact: true },
  // M38 (D-243).
  { table: 'stock_counts', column: 'note', schema: startStockCountSchema.shape.note, exact: true },
  // M5 (D-044, Task 1b): a uuid, 36 characters, in a VARCHAR(64) shared with sync_commands.id.
  { table: 'movements', column: 'clientCommandId', schema: clientCommandId, exact: false },
];

describe('shared validation agrees with the migrated column types', () => {
  let admin: PrismaClient;
  beforeAll(() => {
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });
  afterAll(async () => {
    await admin.$disconnect();
  });

  const columnsOfType = (dataType: string) =>
    admin.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY(${TABLES}) AND data_type = ${dataType}
      ORDER BY table_name, column_name`;
  const asSet = (rows: { table_name: string; column_name: string }[]) =>
    rows.map((r) => `${r.table_name}.${r.column_name}`).sort();

  describe('numbers', () => {
    it('every numeric column in the catalog and ledger tables is covered below', async () => {
      expect(asSet(await columnsOfType('numeric'))).toEqual(
        DECIMAL_COLUMNS.map((c) => `${c.table}.${c.column}`).sort(),
      );
    });

    it.each(DECIMAL_COLUMNS)(
      '$table.$column is numeric(18, $dp) and decimalString($dp) accepts exactly what it holds',
      async ({ table, column, dp }) => {
        const rows = await admin.$queryRaw<{ numeric_precision: number; numeric_scale: number }[]>`
          SELECT numeric_precision, numeric_scale FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}`;
        expect(rows).toHaveLength(1);
        const { numeric_precision: precision, numeric_scale: scale } = rows[0]!;
        expect(precision).toBe(18);
        expect(scale).toBe(dp);

        const schema = decimalString(dp);
        const widest = `${'9'.repeat(precision - scale)}.${'9'.repeat(scale)}`;
        expect(schema.safeParse(widest).success).toBe(true);
        expect(schema.safeParse(`9${widest}`).success).toBe(false);
        expect(schema.safeParse(`1.${'0'.repeat(scale + 1)}`).success).toBe(false);
      },
    );

    it('items.pcsPerBox is an integer column, as the shared schema validates it', async () => {
      const rows = await admin.$queryRaw<{ data_type: string }[]>`
        SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'items' AND column_name = 'pcsPerBox'`;
      expect(rows[0]?.data_type).toBe('integer');
      const base = { code: 'A', nameEn: 'A', categoryId: randomUUID(), unit: 'box' };
      expect(createItemSchema.safeParse({ ...base, pcsPerBox: 1.5 }).success).toBe(false);
      expect(createItemSchema.safeParse({ ...base, pcsPerBox: 12 }).success).toBe(true);
    });

    it('the widest value the schema accepts survives a cast to the column type', async () => {
      // Behavioural twin of the metadata check: the cast raises "numeric field
      // overflow" if the column shape were narrower than validation assumes.
      for (const dp of new Set(DECIMAL_COLUMNS.map((c) => c.dp))) {
        const widest = `${'9'.repeat(18 - dp)}.${'9'.repeat(dp)}`;
        expect(decimalString(dp).safeParse(widest).success).toBe(true);
        const rows = await admin.$queryRawUnsafe<{ v: string }[]>(
          `SELECT ('${widest}')::numeric(18,${dp})::text AS v`,
        );
        expect(rows[0]?.v).toBe(widest);
      }
    });
  });

  describe('text', () => {
    it('every varchar column in the catalog and ledger tables is covered below', async () => {
      const covered = TEXT_COLUMNS.map((c) => `${c.table}.${c.column}`).sort();
      expect(asSet(await columnsOfType('character varying'))).toEqual(covered);
    });

    it.each(TEXT_COLUMNS.map((c) => ({ ...c, max: maxLength(c.schema) })))(
      '$table.$column holds at least the $max characters validation accepts (exact: $exact)',
      async ({ table, column, max, exact }) => {
        const rows = await admin.$queryRaw<{ character_maximum_length: number }[]>`
          SELECT character_maximum_length FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ${table} AND column_name = ${column}`;
        expect(rows).toHaveLength(1);
        const length = rows[0]!.character_maximum_length;
        if (exact) expect(length).toBe(max);
        else expect(length).toBeGreaterThanOrEqual(max);
      },
    );
  });
});
