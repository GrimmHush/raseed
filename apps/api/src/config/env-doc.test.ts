import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ENV_KEYS } from './env';

/**
 * docs/INFRASTRUCTURE.md names every variable per service. This pins the `api` table to the API's own schema
 * (`ENV_KEYS`, from `env.ts`), so a variable added to one and not the other fails here, and the `web` table to the
 * `VITE_*` names the web build reads. The doc is in TEST_READ_DOCS (scripts/ci/changes.mjs): editing it is a code change.
 */
// The segment form is deliberate: it is the positive fixture for the doc-read guard in scripts/ci/ci-scripts.test.mjs.
const DOC = join(__dirname, '..', '..', '..', '..', 'docs', 'INFRASTRUCTURE.md');
const WEB_SRC = join(__dirname, '..', '..', '..', 'web', 'src');
const WEB_DOCKERFILE = join(__dirname, '..', '..', '..', 'web', 'Dockerfile');

/** Documented in the `api` table but not a key of the API's schema, each with its reason. */
const DOC_ONLY: Readonly<Record<string, string>> = {
  RAILWAY_DEPLOYMENT_DRAINING_SECONDS: 'Railway reads it, not the app',
};

const doc = readFileSync(DOC, 'utf8');

/** The lines of the table under `### <heading>` (a heading line that starts with it), up to the next heading. */
function tableRows(heading: string): string[] {
  const lines = doc.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(`### ${heading}`));
  if (start < 0) throw new Error(`no "### ${heading}" heading in INFRASTRUCTURE.md`);
  const rows: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,6} /.test(l)) break;
    if (l.startsWith('|')) rows.push(l);
  }
  return rows.slice(2); // the header row and the separator
}

/** Variable names in the first cell of each row; `PREFIX_*` expands with each `_SUFFIX` the cell names. */
function documented(rows: string[]): Set<string> {
  const names = new Set<string>();
  for (const row of rows) {
    const cell = row.split('|')[1] ?? '';
    const tokens = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    const suffixes = tokens.filter((t) => t.startsWith('_')).map((t) => t.slice(1));
    for (const t of tokens) {
      if (t.startsWith('_')) continue;
      if (t.endsWith('_*')) {
        if (suffixes.length === 0) throw new Error(`"${t}" names no suffixes in its cell`);
        for (const s of suffixes) names.add(`${t.slice(0, -1)}${s}`);
      } else names.add(t);
    }
  }
  return names;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.|\.spec\./.test(n) ? [p] : [];
  });
}

describe('docs/INFRASTRUCTURE.md variables', () => {
  it('the api table (and Local and CI only) lists exactly the schema keys, plus the DOC_ONLY names', () => {
    const docSet = documented([...tableRows('`api`'), ...tableRows('Local and CI only')]);
    const keys = new Set(ENV_KEYS);
    const undocumented = [...keys].filter((k) => !docSet.has(k));
    const unknown = [...docSet].filter((n) => !keys.has(n) && !(n in DOC_ONLY));
    expect({ undocumented, unknown }).toEqual({ undocumented: [], unknown: [] });
    // every DOC_ONLY name is really documented, and really not a key: a stale exemption fails
    for (const n of Object.keys(DOC_ONLY)) {
      expect(docSet.has(n)).toBe(true);
      expect(keys.has(n)).toBe(false);
    }
  });

  it('the web table lists every VITE_* name the web source uses or the Dockerfile declares', () => {
    const used = new Set<string>();
    for (const f of sourceFiles(WEB_SRC)) {
      const code = readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      for (const m of code.matchAll(/\bVITE_[A-Z_]+\b/g)) used.add(m[0]);
    }
    for (const m of readFileSync(WEB_DOCKERFILE, 'utf8').matchAll(/^ARG\s+(VITE_[A-Z_]+)/gm)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(3); // the scan sees the names it should
    const docSet = documented(tableRows('`web`'));
    expect([...used].filter((n) => !docSet.has(n))).toEqual([]);
  });
});
