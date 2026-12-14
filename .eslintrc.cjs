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
 */
/**
 * The same ban, for the same reasons, guards the second cross-tenant client:
 * `prisma.unsafeCrossTenantPlatform` (the `raseed_platform` role, D-055), readable only in
 * `apps/api/src/platform/platform-directory.service.ts`. Each name gets the six selectors above,
 * built by one function so the two can never drift apart.
 *
 * EXEMPTIONS ARE PER NAME, NOT PER RULE. apps/api/.eslintrc.cjs exempts each sole consumer by
 * re-declaring this rule WITHOUT that one name's selectors -- never by turning the rule off,
 * which would let auth.service.ts read the platform client and platform-directory.service.ts
 * the auth client. It finds a name's selectors by the name inside the selector string, which
 * is why each selector below spells the name out.
 */
const CROSS_TENANT_FIELDS = {
  unsafeCrossTenantAuth:
    "prisma.unsafeCrossTenantAuth is the CROSS-TENANT pre-authentication client (raseed_auth, docs/DECISIONS.md D-003) and bypasses Row Level Security. Only apps/api/src/auth/auth.service.ts and apps/api/src/auth/pg-throttler.storage.ts (the rate-limit store, Ruling M10-h) may read it. Use this.prisma.db for the request's tenant-scoped client, or this.prisma.runInTenant to open one.",
  unsafeCrossTenantPlatform:
    "prisma.unsafeCrossTenantPlatform is the CROSS-TENANT platform client (raseed_platform, docs/DECISIONS.md D-055) and reads every company's billing rows outside Row Level Security. Only apps/api/src/platform/platform-directory.service.ts may read it: add a method there, or use this.prisma.db / this.prisma.runInTenant for tenant-scoped work.",
};

function crossTenantSelectors(name, message) {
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

const CROSS_TENANT_CLIENT = Object.entries(CROSS_TENANT_FIELDS).flatMap(([name, message]) =>
  crossTenantSelectors(name, message),
);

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
 * The files it guards. PACKAGE-RELATIVE ON PURPOSE: `pnpm -r lint` runs ESLint in each package, whose .eslintrc.cjs
 * EXTENDS this file, and an extended config's override globs resolve against the extending config's directory
 * (apps/api, packages/shared), not this one; an `apps/api/src/...` glob here matched nothing. So `src/money.ts` is
 * packages/shared's (the only package with one), and the four directories are apps/api's (apps/web has none of
 * them). test/valuation-lint.test.ts lints through the real config chain from both packages.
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

module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2023, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: { node: true, es2023: true },
  ignorePatterns: ['dist', 'node_modules', 'coverage', '*.config.js'],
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
    'no-restricted-syntax': ['error', ...CROSS_TENANT_CLIENT],
  },
  overrides: [
    {
      // An override's no-restricted-syntax REPLACES the array above, so the cross-tenant selectors are spread back in:
      // without them these four directories could read either cross-tenant client.
      files: VALUATION_FILES,
      excludedFiles: VALUATION_FILES_EXEMPT,
      rules: { 'no-restricted-syntax': ['error', ...CROSS_TENANT_CLIENT, ...NO_FLOAT_ARITHMETIC] },
    },
  ],
};
