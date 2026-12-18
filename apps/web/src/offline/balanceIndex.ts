/**
 * A keyed lookup over the cached balances (D-045), built once per snapshot. Imports nothing from
 * `session.ts` or `reference.ts`, so `clearSessionData` can call `clearBalanceIndex` without a cycle.
 */

interface BalanceRow {
  projectId: string;
  itemId: string;
  qty: string;
}

interface Snapshot {
  userId: string;
  asOf: string;
  data: { balances: readonly BalanceRow[] };
}

let index = new Map<string, string>();
/** The snapshot the index was built for, or null when nothing is held. */
let builtFor: string | null = null;
let builds = 0;

/** FNV-1a over the strings given, so two snapshots with one `asOf` but different figures never share an index. */
function contentHash(rows: readonly BalanceRow[]): string {
  let h = 0x811c9dc5;
  const mix = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0xff; // a field boundary, so "ab"+"c" and "a"+"bc" differ
    h = Math.imul(h, 0x01000193);
  };
  for (const row of rows) {
    mix(row.projectId);
    mix(row.itemId);
    mix(row.qty);
  }
  return (h >>> 0).toString(36);
}

/**
 * The cached qty of one ledger as the snapshot holds it, or undefined when it has no row.
 *
 * The snapshot is read afresh from IndexedDB each time, so object identity cannot be the key (as
 * `search.ts` explains). The key is the user, `asOf`, and the content (row count plus a hash over every
 * figure): `asOf` alone is not enough, since two snapshots can share one millisecond with different
 * balances, and a stale figure shown offline is the costliest failure here.
 */
export function balanceQty(reference: Snapshot, projectId: string, itemId: string): string | undefined {
  const rows = reference.data.balances;
  const key = `${reference.userId}|${reference.asOf}|${rows.length}|${contentHash(rows)}`;
  if (key !== builtFor) {
    const next = new Map<string, string>();
    for (const row of rows) next.set(`${row.projectId}|${row.itemId}`, row.qty);
    index = next;
    builtFor = key;
    builds += 1;
  }
  return index.get(`${projectId}|${itemId}`);
}

/** Forgets the index: sign-out (`clearSessionData`) calls this, so no user's balances outlive their session. */
export function clearBalanceIndex(): void {
  index = new Map();
  builtFor = null;
}

/** How many times the index was built; for tests. */
export function balanceIndexBuildCount(): number {
  return builds;
}
