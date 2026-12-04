import { existsSync } from 'node:fs';
import path from 'node:path';
import { runMigration } from './pilot/index';

/**
 * The pilot migration (HANDOVER section 14): `pnpm --filter @raseed/api pilot:migrate [--source dir]
 * [--mappings dir] [--out dir] [--as-of ISO instant]`. Relative paths and the defaults (docs/source,
 * docs/source/mappings, out/pilot, now) are taken from the repository root, found by walking up from
 * the working directory to pnpm-workspace.yaml, so the command means the same from any folder. It
 * reads the client's workbooks and writes only under the out folder.
 */

function repoRoot(from: string): string {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(from);
  }
}

function args(argv: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const m = /^--(source|mappings|out|as-of)(?:=(.*))?$/.exec(flag);
    if (!m) throw new Error(`unknown argument ${flag} (known: --source, --mappings, --out, --as-of)`);
    const value = m[2] ?? argv[++i];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    out[m[1]!] = value;
  }
  return out;
}

async function main(): Promise<void> {
  const a = args(process.argv.slice(2));
  const root = repoRoot(process.cwd());
  const at = (p: string) => path.resolve(root, p);
  const asOf = a['as-of'] === undefined ? new Date() : new Date(a['as-of']);
  if (Number.isNaN(asOf.getTime())) throw new Error(`--as-of ${a['as-of']} is not a date`);
  const outDir = at(a['out'] ?? 'out/pilot');
  const summary = await runMigration({
    sourceDir: at(a['source'] ?? 'docs/source'),
    mappingsDir: at(a['mappings'] ?? 'docs/source/mappings'),
    outDir,
    asOf,
  });
  // eslint-disable-next-line no-console
  console.log(`pilot migration written to ${outDir}\n${JSON.stringify(summary, null, 2)}`);
}

main().catch((e: unknown) => {
  // eslint-disable-next-line no-console
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
