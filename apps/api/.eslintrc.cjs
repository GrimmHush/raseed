/**
 * The cross-tenant client ban lives in the ROOT config, not here: this file covers only
 * `apps/api`, and `pnpm lint` also lints `e2e/` and `playwright.config.ts` with the root
 * config, where a plain `p.unsafeCrossTenantAuth` therefore went unseen. A Playwright
 * fixture importing PrismaService to seed data is a realistic thing to write, so the ban
 * has to load everywhere the repo lints. Each client's sole legitimate consumer is exempted
 * below, from that client's ban only.
 */
// The root rule, re-declared per exempt file without that file's own name: an exemption lifts the
// ban on ONE cross-tenant client and leaves the other in force (root .eslintrc.cjs, D-003, D-055).
const rootCrossTenantRule = require('../../.eslintrc.cjs').rules['no-restricted-syntax'];
function crossTenantRuleWithout(name) {
  const [level, ...selectors] = rootCrossTenantRule;
  const kept = selectors.filter((s) => !s.selector.includes(name));
  if (kept.length !== selectors.length - 6) {
    throw new Error(`expected six cross-tenant selectors naming ${name} in the root .eslintrc.cjs`);
  }
  return [level, ...kept];
}

module.exports = {
  extends: ['../../.eslintrc.cjs'],
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
  },
  overrides: [
    {
      // CLI scripts: console output is their interface.
      files: ['prisma/**', 'scripts/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The sole legitimate consumer of unsafeCrossTenantAuth (D-003). Six call sites (M8 Task 11 added 5 and 6), each
      // marked and audited. src/prisma/prisma.service.ts is NOT exempted as a file: the uses
      // the declaring class cannot avoid carry their own eslint-disable-next-line, so each
      // one stays visible and another could not be added there by accident either.
      // The platform client stays banned here.
      files: ['src/auth/auth.service.ts'],
      rules: { 'no-restricted-syntax': crossTenantRuleWithout('unsafeCrossTenantAuth') },
    },
    {
      // The sole legitimate consumer of unsafeCrossTenantPlatform (D-055). Eight call sites since
      // D-053 (the platform-admin console), each marked "N of 8" and audited. The auth client stays
      // banned here.
      files: ['src/platform/platform-directory.service.ts'],
      rules: { 'no-restricted-syntax': crossTenantRuleWithout('unsafeCrossTenantPlatform') },
    },
  ],
};
