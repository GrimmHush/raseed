// apps/api lint (ESLint 9 flat config, docs/DECISIONS.md D-164). The shared rules are in ../../eslint-shared.cjs;
// globs here resolve against this directory. test/lint-guards.test.ts and test/valuation-lint.test.ts pin the guards.
import globals from 'globals';
import shared from '../../eslint-shared.cjs';

const { baseConfig, crossTenantSelectors, TS_FILES, TYPED_PROMISE_RULES } = shared;

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname, globals: globals.node }),
  { files: TS_FILES, rules: TYPED_PROMISE_RULES },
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
    // M18 T5 (D-169): a controller holds no Prisma client; its data access lives in a service, so the handler stays
    // thin and the transaction it runs in is the interceptor's. Import-based: it does not see a client reached another
    // way (currentTenant().db, or one a service hands back), which review still catches. health/ (the readiness probe's
    // own query) and jobs/ (the job trigger, outside any tenant) are the exemptions. The second glob catches an
    // explicit extension ('.../prisma.service.js' or '.ts'), which NodeNext also compiles.
    // Add further import bans to this same patterns list (flat config replaces a rule's options per block).
    files: ['src/**/*.controller.ts'],
    ignores: ['src/health/**', 'src/jobs/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/prisma/prisma.service', '**/prisma/prisma.service.*'],
              message:
                'A controller holds no Prisma client (D-169): move the query into the module\'s service and call that.',
            },
          ],
        },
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
    // The platform client stays banned here: the exemption is per name, never the rule turned off.
    files: ['src/auth/auth.service.ts', 'src/auth/pg-throttler.storage.ts'],
    rules: { 'no-restricted-syntax': ['error', ...crossTenantSelectors(['unsafeCrossTenantAuth'])] },
  },
  {
    // The sole legitimate consumer of unsafeCrossTenantPlatform (D-055). Twenty-seven call sites since
    // M16 Task 2 (the unapplied-payment resolve), each marked "cross-tenant call N of 27" and audited.
    // The auth client stays banned here.
    files: ['src/platform/platform-directory.service.ts'],
    rules: { 'no-restricted-syntax': ['error', ...crossTenantSelectors(['unsafeCrossTenantPlatform'])] },
  },
];
