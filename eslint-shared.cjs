/**
 * The lint rules every package shares (ESLint 9 flat config, docs/DECISIONS.md D-164). Each package has its own
 * `eslint.config.mjs` (apps/api, apps/web, packages/shared, and the root one for e2e/ and the Playwright configs),
 * which builds on `baseConfig` below. One config per package ON PURPOSE: flat config resolves a `files` glob against
 * the directory of the config file in use, so `src/valuation/**` here means apps/api's and `src/money.ts`
 * packages/shared's. A single root config with these globs would silently match nothing (VALUATION_FILES below).
 *
 * apps/api/test/lint-guards.test.ts and valuation-lint.test.ts lint through the real configs and fail if a guard
 * here stops firing, or starts firing where it is exempted.
 */
const js = require('@eslint/js');
const tsPlugin = require('@typescript-eslint/eslint-plugin');

/**
 * `prisma.unsafeCrossTenantAuth` is the cross-tenant pre-authentication client (the
 * `raseed_auth` role, docs/DECISIONS.md D-003). It runs outside every tenant policy, so it
 * is one of the two objects here that can see across companies (the other is below).
 * `PrismaService` is a `@Global()` provider, which puts the field within reach of every
 * module that injects it; this rule is what keeps the audited call sites in
 * `src/auth/auth.service.ts` and `src/auth/pg-throttler.storage.ts` (Ruling M10-h) the only
 * ones, and it fails the build rather than asking a reviewer to grep.
 *
 * IT MATCHES THE PROPERTY NAME, NOT THE OBJECT. An earlier version matched the object
 * expression (`this.prisma.*`, `prisma.*`) and three shapes walked straight past it:
 * destructuring (`const { auth } = this.prisma`), aliasing (`const p = this.prisma; p.auth`)
 * and reading it off a resolved provider (`app.get(PrismaService).auth`, whose object is a
 * call expression with no name at all) -- the last being what a test or probe module reaches
 * for first. Nothing can avoid NAMING the property, so the name is what is restricted. The
 * field was renamed from `auth` to a name unique in this codebase precisely so that this is
 * possible without false positives: `req.auth` and `this.auth` (the injected AuthService)
 * are untouched.
 *
 * Covered: member reads in any shape, computed reads with a string literal
 * (`x['unsafeCrossTenantAuth']`) or a single-part template, destructuring in a declaration
 * or a parameter, and renaming destructure (`const { unsafeCrossTenantAuth: db } = ...`).
 *
 * NOT covered, stated exactly rather than generally, because this comment and D-003 have
 * each overstated this rule once already. The rule is syntactic: it matches the name where
 * it is written. It does not see a key reached indirectly -- `x[NAME]` for a `const NAME`,
 * a concatenation, `Reflect.get`, `Object.getOwnPropertyDescriptor` -- nor a helper that
 * RETURNS the client, nor a function taking it as a parameter. None of those happens by
 * accident; each takes a deliberate line, and the review that found them said so. The rule
 * guards a chokepoint and makes the ordinary routes fail the build. Removing the chokepoint
 * -- moving the client into `AuthModule` behind its own provider -- is the structural fix,
 * deferred in D-003 with its reason.
 *
 * The same ban, for the same reasons, guards the second cross-tenant client:
 * `prisma.unsafeCrossTenantPlatform` (the `raseed_platform` role, D-055), readable only in
 * `apps/api/src/platform/platform-directory.service.ts`. Each name gets the six selectors in
 * `selectorsFor`, built by one function so the two can never drift apart.
 *
 * The ban loads everywhere the repo lints, the root config (e2e/, the Playwright configs) included: a Playwright
 * fixture importing PrismaService to seed data is a realistic thing to write.
 */
const CROSS_TENANT_FIELDS = {
  unsafeCrossTenantAuth:
    "prisma.unsafeCrossTenantAuth is the CROSS-TENANT pre-authentication client (raseed_auth, docs/DECISIONS.md D-003) and bypasses Row Level Security. Only apps/api/src/auth/auth.service.ts and apps/api/src/auth/pg-throttler.storage.ts (the rate-limit store, Ruling M10-h) may read it. Use this.prisma.db for the request's tenant-scoped client, or this.prisma.runInTenant to open one.",
  unsafeCrossTenantPlatform:
    "prisma.unsafeCrossTenantPlatform is the CROSS-TENANT platform client (raseed_platform, docs/DECISIONS.md D-055) and reads every company's billing rows outside Row Level Security. Only apps/api/src/platform/platform-directory.service.ts may read it: add a method there, or use this.prisma.db / this.prisma.runInTenant for tenant-scoped work.",
};

function selectorsFor(name, message) {
  return [
    // `a.NAME`, `this.prisma.NAME`, `app.get(PrismaService).NAME`, `p.NAME` after an alias.
    { selector: `MemberExpression[property.name='${name}']`, message },
    // The computed form, which is a Literal rather than an Identifier.
    { selector: `MemberExpression[computed=true][property.value='${name}']`, message },
    // A single-part template literal has `quasis`, so neither `name` nor `value` matches it.
    { selector: `MemberExpression[computed=true] > TemplateLiteral > TemplateElement[value.raw='${name}']`, message },
    // `const { NAME } = ...` and `const { NAME: db } = ...`. An ObjectPattern is not a
    // MemberExpression, so it needs its own selector.
    { selector: `ObjectPattern > Property[key.name='${name}']`, message },
    { selector: `ObjectPattern > Property[key.value='${name}']`, message },
    // `const { [`NAME`]: db } = ...` -- a computed template-literal key.
    {
      selector: `ObjectPattern > Property[computed=true] > TemplateLiteral > TemplateElement[value.raw='${name}']`,
      message,
    },
  ];
}

/**
 * The cross-tenant selectors, minus the clients named in `allowed`.
 *
 * EXEMPTIONS ARE PER NAME, NOT PER RULE. apps/api/eslint.config.mjs exempts each sole consumer by re-declaring
 * `no-restricted-syntax` with `crossTenantSelectors(['<that name>'])` -- never by turning the rule off, which would
 * let auth.service.ts read the platform client and platform-directory.service.ts the auth client. Note that a later
 * config object's `no-restricted-syntax` REPLACES the earlier one's options, so any override of that rule spreads
 * these selectors back in (the valuation rule below does).
 */
function crossTenantSelectors(allowed = []) {
  for (const name of allowed) {
    if (!Object.prototype.hasOwnProperty.call(CROSS_TENANT_FIELDS, name)) {
      throw new Error(`crossTenantSelectors: ${name} is not a cross-tenant client`);
    }
  }
  return Object.entries(CROSS_TENANT_FIELDS)
    .filter(([name]) => !allowed.includes(name))
    .flatMap(([name, message]) => selectorsFor(name, message));
}

/**
 * Checklist 11 (C1, D-118): the valuation computes in decimal.js only. A JavaScript number in a money, quantity or
 * cost calculation rounds in binary and drifts by cents, so these four ways of making one are banned in the code
 * that values the ledger and reports it, and in the shared money helpers. A display boundary that needs a number
 * (exceljs writes numeric cells) is a named exemption, below; nothing else is.
 *
 * Syntactic, like the rule above: it sees the name where it is written (`Number(x)`, `Number.parseFloat(x)`,
 * `parseInt(x)`, `Math.round(x)`), not an alias or `+x`.
 */
const NO_FLOAT_MESSAGE =
  'Money, quantities and costs are decimal.js only in the valuation (C1, docs/DECISIONS.md D-118): use dec() and the rounders in @raseed/shared money.ts, never a JavaScript number.';
const NO_FLOAT_ARITHMETIC = [
  { selector: "CallExpression[callee.type='Identifier'][callee.name='Number']", message: NO_FLOAT_MESSAGE },
  { selector: "NewExpression[callee.type='Identifier'][callee.name='Number']", message: NO_FLOAT_MESSAGE },
  { selector: "CallExpression[callee.type='Identifier'][callee.name=/^parse(Float|Int)$/]", message: NO_FLOAT_MESSAGE },
  { selector: "MemberExpression[object.name='Number'][property.name=/^parse(Float|Int)$/]", message: NO_FLOAT_MESSAGE },
  { selector: "MemberExpression[object.name='Math'][property.name='round']", message: NO_FLOAT_MESSAGE },
];
/**
 * The files it guards. PACKAGE-RELATIVE ON PURPOSE: each package's eslint.config.mjs includes `baseConfig`, and flat
 * config resolves these globs against THAT config file's directory (apps/api, packages/shared), not this one; an
 * `apps/api/src/...` glob here would match nothing. So `src/money.ts` is packages/shared's (the only package with
 * one), and the four directories are apps/api's (apps/web has none of them). apps/api/test/valuation-lint.test.ts
 * lints through the real configs from both packages.
 */
const VALUATION_FILES = [
  'src/valuation/**',
  'src/movements/**',
  'src/reports/**',
  'src/dashboard/**',
  'src/money.ts',
];
/** exceljs writes numeric cells: the display boundary (D-033), and the one named exemption. */
const VALUATION_FILES_EXEMPT = ['src/reports/excel.renderer.ts'];

/**
 * The browser floor (docs/DECISIONS.md D-102; ruling M13-d, F-1, F-2): Chrome/Edge 92, Firefox 98, Safari and iOS
 * 15.4, Samsung Internet 16. esbuild lowers SYNTAX to `build.target`; it never polyfills a library call, so a newer
 * API ships as is and throws a TypeError on the floor (final review I1: Object.hasOwn, Chrome 93, crashed the item
 * card and /transfers on Chrome 92). This guard fails the lint for the APIs above the floor most likely to be
 * reached for. It is syntactic: it sees the name where it is written, not an alias.
 *
 * Used by apps/web and packages/shared (whose code runs in the browser), for `src` only. Tests run in Node and are
 * exempt (BROWSER_TEST_FILES). Raise an entry only when the floor in vite.config.ts, browserslist and
 * pwaConfig.test.ts moves above it.
 */
const ABOVE_FLOOR = 'is above the browser floor (D-102)';
const BROWSER_FLOOR_RULES = {
  'no-restricted-properties': ['error',
    { object: 'Object', property: 'hasOwn', message: `Object.hasOwn (Chrome 93) ${ABOVE_FLOOR}. Use Object.prototype.hasOwnProperty.call(obj, key).` },
    { object: 'Object', property: 'groupBy', message: `Object.groupBy (Chrome 117) ${ABOVE_FLOOR}.` },
    { object: 'Map', property: 'groupBy', message: `Map.groupBy (Chrome 117) ${ABOVE_FLOOR}.` },
    { object: 'Promise', property: 'withResolvers', message: `Promise.withResolvers (Chrome 119) ${ABOVE_FLOOR}.` },
    { object: 'Array', property: 'fromAsync', message: `Array.fromAsync (Chrome 121) ${ABOVE_FLOOR}.` },
    { object: 'AbortSignal', property: 'timeout', message: `AbortSignal.timeout (Chrome 103, Safari 16) ${ABOVE_FLOOR}. Use withTimeout (api/client.ts).` },
    { object: 'AbortSignal', property: 'any', message: `AbortSignal.any (Chrome 116) ${ABOVE_FLOOR}.` },
    { object: 'window', property: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
    { object: 'globalThis', property: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
    { object: 'self', property: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
    // On any object: the ES2023 array methods.
    { property: 'findLast', message: `Array.prototype.findLast (Chrome 97) ${ABOVE_FLOOR}.` },
    { property: 'findLastIndex', message: `Array.prototype.findLastIndex (Chrome 97) ${ABOVE_FLOOR}.` },
    { property: 'toSorted', message: `Array.prototype.toSorted (Chrome 110) ${ABOVE_FLOOR}. Copy, then sort.` },
    { property: 'toReversed', message: `Array.prototype.toReversed (Chrome 110) ${ABOVE_FLOOR}.` },
    { property: 'toSpliced', message: `Array.prototype.toSpliced (Chrome 110) ${ABOVE_FLOOR}.` },
  ],
  'no-restricted-globals': ['error',
    { name: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
  ],
};
/** Files that run in Node (vitest), not in the browser. */
const BROWSER_TEST_FILES = ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/test/**'];

/** The floor as config objects: in force under `src`, lifted for the tests. */
const browserFloor = () => [
  { files: ['src/**'], rules: BROWSER_FLOOR_RULES },
  { files: BROWSER_TEST_FILES, rules: { 'no-restricted-properties': 'off', 'no-restricted-globals': 'off' } },
];

const TS_FILES = ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'];

/** The type-aware promise rules each package (apps/api, apps/web, packages/shared) turns on. */
const TYPED_PROMISE_RULES = {
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/no-misused-promises': 'error',
  '@typescript-eslint/await-thenable': 'error',
};

/**
 * What every package's config starts with (the old root .eslintrc.cjs): eslint and typescript-eslint recommended,
 * the TS parser with the package's own tsconfig for the type-aware rules, the cross-tenant ban, and the valuation
 * float ban. `globals` comes from the caller (node, or browser for apps/web src).
 */
function baseConfig({ tsconfigRootDir, project = ['./tsconfig.json'], globals }) {
  return [
    { ignores: ['**/dist/**', '**/coverage/**', '**/*.config.js'] },
    js.configs.recommended,
    ...tsPlugin.configs['flat/recommended'],
    {
      files: TS_FILES,
      languageOptions: {
        ecmaVersion: 2023,
        sourceType: 'module',
        globals,
        parserOptions: { project, tsconfigRootDir },
      },
    },
    {
      // No `files`: the syntactic bans hold for any file a package lints, a future .js/.mjs one included.
      rules: {
        '@typescript-eslint/no-unused-vars': ['error', {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // `const { email, ...rest } = x` is the idiomatic way to omit a key;
          // the destructured name is unused by design and the rest sibling is used.
          ignoreRestSiblings: true,
        }],
        '@typescript-eslint/no-explicit-any': 'error',
        'no-console': ['warn', { allow: ['warn', 'error'] }],
        'no-restricted-syntax': ['error', ...crossTenantSelectors()],
      },
    },
    {
      // This rule REPLACES the array above for these files, so the cross-tenant selectors are spread back in:
      // without them these four directories could read either cross-tenant client.
      files: VALUATION_FILES,
      ignores: VALUATION_FILES_EXEMPT,
      rules: { 'no-restricted-syntax': ['error', ...crossTenantSelectors(), ...NO_FLOAT_ARITHMETIC] },
    },
  ];
}

module.exports = {
  CROSS_TENANT_FIELDS,
  crossTenantSelectors,
  NO_FLOAT_ARITHMETIC,
  VALUATION_FILES,
  VALUATION_FILES_EXEMPT,
  BROWSER_FLOOR_RULES,
  BROWSER_TEST_FILES,
  browserFloor,
  TS_FILES,
  TYPED_PROMISE_RULES,
  baseConfig,
};
