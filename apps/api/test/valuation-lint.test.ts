import path from 'node:path';
// eslint is the root workspace's dev dependency (8.57.1), resolved from the repo root.
import { ESLint } from 'eslint';

/**
 * Checklist 11 (C1, D-118): the root .eslintrc.cjs bans `Number(`, `parseFloat`, `parseInt` and `Math.round` in the
 * valuation, movements, reports and dashboard code and in packages/shared money.ts. Linted through the REAL config
 * chain, from each package, as `pnpm -r lint` runs it: the override's globs resolve against the extending package's
 * config, which a glob written from the repo root silently missed. `lintText` with the path of a real file in the
 * guarded directory, so typescript-eslint's `parserOptions.project` accepts it.
 */
const REPO = path.resolve(__dirname, '../../..');
const API = path.join(REPO, 'apps/api');
const SHARED = path.join(REPO, 'packages/shared');
const FLOAT_BAN = /decimal\.js only in the valuation/;

/** One ESLint per package root, shared by every case: each instance re-reads the config chain and the TS program. */
const linters = new Map<string, ESLint>();

async function messagesFor(cwd: string, file: string, code: string): Promise<string[]> {
  let eslint = linters.get(cwd);
  if (!eslint) {
    eslint = new ESLint({ cwd });
    linters.set(cwd, eslint);
  }
  const [result] = await eslint.lintText(code, { filePath: path.join(cwd, file) });
  const messages = result?.messages ?? [];
  // A fatal message (parse error, file outside the TS project) fails loudly instead of reading as "no ban fired".
  const fatal = messages.filter((m) => m.fatal || m.ruleId === null).map((m) => `fatal: ${m.message}`);
  if (fatal.length > 0) throw new Error(`ESLint could not lint ${file}: ${fatal.join('; ')}`);
  return messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.message);
}

describe('the valuation float ban (C1, D-118)', () => {
  it.each([
    ['Number(x) * y', 'export const f = (x: string, y: number): number => Number(x) * y;\n'],
    ['parseFloat', 'export const f = (x: string): number => parseFloat(x);\n'],
    ['Number.parseInt', 'export const f = (x: string): number => Number.parseInt(x, 10);\n'],
    ['Math.round', 'export const f = (x: number): number => Math.round(x * 100) / 100;\n'],
  ])('refuses %s in apps/api/src/valuation', async (_name, code) => {
    const messages = await messagesFor(API, 'src/valuation/replay.ts', code);
    expect(messages).toEqual(expect.arrayContaining([expect.stringMatching(FLOAT_BAN)]));
  });

  it.each(['src/movements/stock-figures.ts', 'src/reports/reports.service.ts', 'src/dashboard/dashboard.service.ts'])(
    'refuses Number(x) * y in %s too',
    async (file) => {
      const messages = await messagesFor(API, file, 'export const f = (x: string, y: number): number => Number(x) * y;\n');
      expect(messages).toEqual(expect.arrayContaining([expect.stringMatching(FLOAT_BAN)]));
    },
  );

  it('refuses it in packages/shared money.ts', async () => {
    const messages = await messagesFor(SHARED, 'src/money.ts', 'export const f = (x: string, y: number): number => Number(x) * y;\n');
    expect(messages).toEqual(expect.arrayContaining([expect.stringMatching(FLOAT_BAN)]));
  });

  it('keeps the cross-tenant ban in force there (the override replaces the base array, so it spreads it back in)', async () => {
    const messages = await messagesFor(
      API,
      'src/valuation/replay.ts',
      'export const f = (p: { unsafeCrossTenantAuth: unknown }): unknown => p.unsafeCrossTenantAuth;\n',
    );
    expect(messages.some((m) => /CROSS-TENANT pre-authentication client/.test(m))).toBe(true);
  });

  it('exempts the named display boundary, excel.renderer.ts, and nothing outside the four directories', async () => {
    const code = 'export const f = (x: string, y: number): number => Number(x) * y;\n';
    expect(await messagesFor(API, 'src/reports/excel.renderer.ts', code)).toEqual([]);
    expect(await messagesFor(API, 'src/billing/pricing.ts', code)).toEqual([]);
    expect(await messagesFor(SHARED, 'src/format.ts', code)).toEqual([]);
  });
});
