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
      // Checklist 10 item 6: raw SQL in the app is the tagged-template form only, which Prisma parameterises. The
      // string-building forms are banned under src (test/append-only.e2e-spec.ts uses them on purpose).
      files: ['src/**'],
      rules: {
        'no-restricted-properties': [
          'error',
          { property: '$queryRawUnsafe', message: 'Use the tagged template $queryRaw`...`: it parameterises every value.' },
          { property: '$executeRawUnsafe', message: 'Use the tagged template $executeRaw`...`: it parameterises every value.' },
          { object: 'Prisma', property: 'raw', message: 'Prisma.raw splices text into SQL unescaped; use Prisma.sql with values.' },
        ],
      },
    },
    {
      // The two legitimate consumers of unsafeCrossTenantAuth (D-003, Ruling M10-h), eleven call sites in
      // all, each marked and audited: src/auth/auth.service.ts has seven ("cross-tenant call N of 7"; M8
      // Task 11 added 5 and 6, M11 Task 4 added 7), and src/auth/pg-throttler.storage.ts, the shared rate-limit store
      // (D-085), has four ("rate-limit call N of 4"), on rate_limit_buckets only.
      // src/prisma/prisma.service.ts is NOT exempted as a file: the uses
      // the declaring class cannot avoid carry their own eslint-disable-next-line, so each
      // one stays visible and another could not be added there by accident either.
      // The platform client stays banned here.
      files: ['src/auth/auth.service.ts', 'src/auth/pg-throttler.storage.ts'],
      rules: { 'no-restricted-syntax': crossTenantRuleWithout('unsafeCrossTenantAuth') },
    },
    {
      // The sole legitimate consumer of unsafeCrossTenantPlatform (D-055). Twenty-seven call sites since
      // M16 Task 2 (the unapplied-payment resolve), each marked "cross-tenant call N of 27" and audited.
      // The auth client stays banned here.
      files: ['src/platform/platform-directory.service.ts'],
      rules: { 'no-restricted-syntax': crossTenantRuleWithout('unsafeCrossTenantPlatform') },
    },
  ],
};
