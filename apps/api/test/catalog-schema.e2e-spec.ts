import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { MONEY_DP, QTY_DP, UNIT_COST_DP, createItemSchema, decimalString } from '@raseed/shared';

// Ties the shared validation constants to the real column types. decimalString()
// caps integer digits at 18 minus the scale, derived from the migration's
// Decimal(18, s) columns; nothing else connects the two, so a later migration
// that widened or narrowed a column would leave validation silently disagreeing
// (a 422 that should have been accepted, or a numeric-overflow 500 at the database).
const COLUMNS: { table: string; column: string; dp: number }[] = [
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
];

describe('shared decimal validation agrees with the migrated column types', () => {
  let admin: PrismaClient;
  beforeAll(() => {
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });
  afterAll(async () => {
    await admin.$disconnect();
  });

  it.each(COLUMNS)(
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
    expect(createItemSchema.safeParse({ code: 'A', nameEn: 'A', categoryId: randomUUID(), unit: 'box', pcsPerBox: 1.5 }).success).toBe(false);
    expect(createItemSchema.safeParse({ code: 'A', nameEn: 'A', categoryId: randomUUID(), unit: 'box', pcsPerBox: 12 }).success).toBe(true);
  });

  it('the widest value the schema accepts survives a cast to the column type', async () => {
    // Behavioural twin of the metadata check: the cast raises "numeric field
    // overflow" if the column shape were narrower than validation assumes.
    for (const dp of new Set(COLUMNS.map((c) => c.dp))) {
      const widest = `${'9'.repeat(18 - dp)}.${'9'.repeat(dp)}`;
      expect(decimalString(dp).safeParse(widest).success).toBe(true);
      const rows = await admin.$queryRawUnsafe<{ v: string }[]>(
        `SELECT ('${widest}')::numeric(18,${dp})::text AS v`,
      );
      expect(rows[0]?.v).toBe(widest);
    }
  });
});
