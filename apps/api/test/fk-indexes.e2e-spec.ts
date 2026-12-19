import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';

/**
 * M24 Task 1 (migration 20261220100000_m24_fk_indexes, D-195): every foreign key in the public schema has an index
 * that covers it. Without one, a delete or key update on the parent table scans the child table to check the
 * constraint, and tenant deletion (`DELETE FROM companies`, which cascades) pays that for every cascaded row.
 *
 * The coverage rule: a foreign key is covered when a non-partial, non-expression, valid index has, among its first n
 * key columns, as a set, exactly the foreign key's n columns; or, for a two-column foreign key that contains
 * "companyId" (the tenant keys of D-014), when an index's first column is the other column. A uuid is globally
 * unique, so "companyId" adds nothing to the lookup. A partial index does not count: it can only answer queries that
 * repeat its predicate, and the constraint check does not.
 *
 * `uncoveredForeignKeys` applies the rule in SQL to the catalog. A table added by a later migration is checked by the
 * first test, so a new foreign key without an index fails CI. The other two tests are controls: they prove the guard
 * reports a bare foreign key and accepts the two-column tenant shape, inside transactions that are rolled back.
 */
type UncoveredForeignKey = { table: string; constraint: string; columns: string[] };

async function uncoveredForeignKeys(db: { $queryRaw: PrismaClient['$queryRaw'] }): Promise<UncoveredForeignKey[]> {
  return db.$queryRaw<UncoveredForeignKey[]>`
    SELECT cl.relname::text AS "table",
           c.conname::text AS "constraint",
           (SELECT array_agg(a.attname::text ORDER BY k.ord)
              FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS "columns"
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
     WHERE c.contype = 'f'
       AND c.connamespace = 'public'::regnamespace
       AND NOT EXISTS (
         SELECT 1
           FROM pg_index i
          WHERE i.indrelid = c.conrelid
            AND i.indisvalid
            AND i.indpred IS NULL
            AND i.indexprs IS NULL
            AND (
              -- The foreign key's columns, as a set, are the index's leading columns.
              (i.indnkeyatts >= cardinality(c.conkey)
                 AND (SELECT array_agg(u.attnum ORDER BY u.attnum)
                        FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS u(attnum, ord)
                       WHERE u.ord <= cardinality(c.conkey))
                     = (SELECT array_agg(k.attnum ORDER BY k.attnum) FROM unnest(c.conkey) AS k(attnum)))
              OR
              -- A two-column tenant key: the index leads with the column that is not "companyId".
              (cardinality(c.conkey) = 2
                 AND EXISTS (SELECT 1 FROM pg_attribute ca
                              WHERE ca.attrelid = c.conrelid AND ca.attname = 'companyId' AND ca.attnum = ANY (c.conkey))
                 AND i.indkey[0] = ANY (ARRAY(
                       SELECT k.attnum FROM unnest(c.conkey) AS k(attnum)
                         JOIN pg_attribute ka ON ka.attrelid = c.conrelid AND ka.attnum = k.attnum
                        WHERE ka.attname <> 'companyId')))
            )
       )
     ORDER BY cl.relname::text COLLATE "C", c.conname::text COLLATE "C"`;
}

describe('every foreign key is indexed (M24, D-195)', () => {
  let admin: PrismaClient;

  beforeAll(() => {
    config({ path: `${__dirname}/../../../.env` });
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });

  afterAll(async () => {
    await admin.$disconnect();
  });

  it('every foreign key in the public schema has an index that covers it', async () => {
    expect(await uncoveredForeignKeys(admin)).toEqual([]);
  });

  it('reports an unindexed foreign key (negative control)', async () => {
    const ROLLBACK = new Error('rollback');
    await expect(
      admin.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('CREATE TABLE m24_fk_probe (id uuid PRIMARY KEY, "itemId" uuid REFERENCES items(id))');
        expect(await uncoveredForeignKeys(tx)).toEqual([
          { table: 'm24_fk_probe', constraint: 'm24_fk_probe_itemId_fkey', columns: ['itemId'] },
        ]);
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  });

  it('accepts a two-column tenant key covered by an index on its other column', async () => {
    const ROLLBACK = new Error('rollback');
    await expect(
      admin.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          'CREATE TABLE m24_fk_probe2 ("companyId" uuid, "itemId" uuid, FOREIGN KEY ("companyId", "itemId") REFERENCES items("companyId", id))',
        );
        // Without an index the key is reported, so the acceptance below is the index's doing.
        expect(await uncoveredForeignKeys(tx)).toEqual([
          { table: 'm24_fk_probe2', constraint: 'm24_fk_probe2_companyId_itemId_fkey', columns: ['companyId', 'itemId'] },
        ]);
        await tx.$executeRawUnsafe('CREATE INDEX ON m24_fk_probe2 ("itemId")');
        expect(await uncoveredForeignKeys(tx)).toEqual([]);
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  });
});
