/**
 * `prisma.unsafeCrossTenantAuth` is the cross-tenant pre-authentication client (the
 * `raseed_auth` role, docs/DECISIONS.md D-003). It runs outside every tenant policy, so it
 * is the one object here that can see across companies. `PrismaService` is a `@Global()`
 * provider, which puts the field within reach of every module that injects it; this rule is
 * what keeps the four audited call sites in `src/auth/auth.service.ts` the only ones, and it
 * fails the build rather than asking a reviewer to grep.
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
const CROSS_TENANT_MESSAGE =
  'prisma.unsafeCrossTenantAuth is the CROSS-TENANT pre-authentication client (raseed_auth, docs/DECISIONS.md D-003) and bypasses Row Level Security. Only apps/api/src/auth/auth.service.ts may read it. Use this.prisma.db for the request\'s tenant-scoped client, or this.prisma.runInTenant to open one.';

const CROSS_TENANT_CLIENT = [
  {
    // `a.unsafeCrossTenantAuth`, `this.prisma.unsafeCrossTenantAuth`,
    // `app.get(PrismaService).unsafeCrossTenantAuth`, `p.unsafeCrossTenantAuth` after an alias.
    selector: "MemberExpression[property.name='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
  {
    // The computed form, which is a Literal rather than an Identifier.
    selector: "MemberExpression[computed=true][property.value='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
  {
    // A single-part template literal has `quasis`, so neither `name` nor `value` matches it.
    selector:
      "MemberExpression[computed=true] > TemplateLiteral > TemplateElement[value.raw='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
  {
    // `const { unsafeCrossTenantAuth } = ...` and `const { unsafeCrossTenantAuth: db } = ...`.
    // An ObjectPattern is not a MemberExpression, so it needs its own selector.
    selector: "ObjectPattern > Property[key.name='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
  {
    selector: "ObjectPattern > Property[key.value='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
  {
    // `const { [`unsafeCrossTenantAuth`]: db } = ...` -- a computed template-literal key.
    selector:
      "ObjectPattern > Property[computed=true] > TemplateLiteral > TemplateElement[value.raw='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
];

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
};
