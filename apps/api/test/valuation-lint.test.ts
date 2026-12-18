import path from 'node:path';
import { LintBatch } from './helpers/lint-text';

/**
 * Checklist 11 (C1, D-118): the shared lint config (eslint-shared.cjs NO_FLOAT_ARITHMETIC) bans `Number(`,
 * `parseFloat`, `parseInt` and `Math.round` in the valuation, movements, reports and dashboard code and in
 * packages/shared money.ts. Linted through the REAL config, from each package, as `pnpm -r lint` runs it: the globs
 * are package-relative, and a glob written from the repo root silently matched nothing. `lintText` with the path of
 * a real file in the guarded directory, so typescript-eslint's `parserOptions.project` accepts it. ESLint runs in a
 * child process (helpers/lint-text.ts says why).
 */
const REPO = path.resolve(__dirname, '../../..');
const API = path.join(REPO, 'apps/api');
const SHARED = path.join(REPO, 'packages/shared');
const FLOAT_BAN = /decimal\.js only in the valuation/;
const CROSS_TENANT_AUTH = /CROSS-TENANT pre-authentication client/;
const RULE = 'no-restricted-syntax';

const NUMBER_TIMES = 'export const f = (x: string, y: number): number => Number(x) * y;\n';
const CROSS_TENANT = 'export const f = (p: { unsafeCrossTenantAuth: unknown }): unknown => p.unsafeCrossTenantAuth;\n';

const lints = new LintBatch();

const inValuation = (
  [
    ['Number(x) * y', NUMBER_TIMES],
    ['parseFloat', 'export const f = (x: string): number => parseFloat(x);\n'],
    ['Number.parseInt', 'export const f = (x: string): number => Number.parseInt(x, 10);\n'],
    ['Math.round', 'export const f = (x: number): number => Math.round(x * 100) / 100;\n'],
  ] as const
).map(([name, code]) => [name, lints.add(API, 'src/valuation/replay.ts', code)] as const);

const inOtherDirs = ['src/movements/stock-figures.ts', 'src/reports/reports.service.ts', 'src/dashboard/dashboard.service.ts'].map(
  (file) => [file, lints.add(API, file, NUMBER_TIMES)] as const,
);

const inMoney = lints.add(SHARED, 'src/money.ts', NUMBER_TIMES);
const crossTenantInValuation = lints.add(API, 'src/valuation/replay.ts', CROSS_TENANT);

const OUTSIDE = [
  [API, 'src/reports/excel.renderer.ts'],
  [API, 'src/billing/pricing.ts'],
  [SHARED, 'src/format.ts'],
] as const;
const outside = OUTSIDE.map(([cwd, file]) => ({
  file,
  float: lints.add(cwd, file, NUMBER_TIMES),
  control: lints.add(cwd, file, CROSS_TENANT),
}));

beforeAll(() => lints.run(), 300_000);

describe('the valuation float ban (C1, D-118)', () => {
  it.each(inValuation)('refuses %s in apps/api/src/valuation', (_name, lint) => {
    expect(lint.messages(RULE)).toEqual(expect.arrayContaining([expect.stringMatching(FLOAT_BAN)]));
  });

  it.each(inOtherDirs)('refuses Number(x) * y in %s too', (_file, lint) => {
    expect(lint.messages(RULE)).toEqual(expect.arrayContaining([expect.stringMatching(FLOAT_BAN)]));
  });

  it('refuses it in packages/shared money.ts', () => {
    expect(inMoney.messages(RULE)).toEqual(expect.arrayContaining([expect.stringMatching(FLOAT_BAN)]));
  });

  it('keeps the cross-tenant ban in force there (the valuation rule spreads the cross-tenant selectors back in)', () => {
    expect(crossTenantInValuation.messages(RULE).some((m) => CROSS_TENANT_AUTH.test(m))).toBe(true);
  });

  it('exempts the named display boundary, excel.renderer.ts, and nothing outside the four directories', () => {
    for (const { file, float, control } of outside) {
      expect([file, float.messages(RULE)]).toEqual([file, []]);
      // The control: the same path does report what the given text does, so the empty array above is this code's.
      expect([file, control.messages(RULE).some((m) => CROSS_TENANT_AUTH.test(m))]).toEqual([file, true]);
    }
  });
});
