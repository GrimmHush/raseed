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
 * (`x['unsafeCrossTenantAuth']`), destructuring in a declaration or a parameter, and
 * renaming destructure (`const { unsafeCrossTenantAuth: db } = ...`).
 */
const CROSS_TENANT_MESSAGE =
  'prisma.auth is the CROSS-TENANT pre-authentication client (raseed_auth, docs/DECISIONS.md D-003) and bypasses Row Level Security. Only apps/api/src/auth/auth.service.ts may read it. Use this.prisma.db for the request\'s tenant-scoped client, or this.prisma.runInTenant to open one.';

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
    // `const { unsafeCrossTenantAuth } = ...` and `const { unsafeCrossTenantAuth: db } = ...`.
    // An ObjectPattern is not a MemberExpression, so it needs its own selector.
    selector: "ObjectPattern > Property[key.name='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
  {
    selector: "ObjectPattern > Property[key.value='unsafeCrossTenantAuth']",
    message: CROSS_TENANT_MESSAGE,
  },
];

module.exports = {
  extends: ['../../.eslintrc.cjs'],
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
    'no-restricted-syntax': ['error', ...CROSS_TENANT_CLIENT],
  },
  overrides: [
    {
      // CLI script: console output is its interface.
      files: ['prisma/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The sole legitimate consumer (D-003). Four call sites, each marked and audited.
      // src/prisma/prisma.service.ts is NOT exempted as a file: the four uses the
      // declaring class cannot avoid carry their own eslint-disable-next-line, so each
      // one stays visible and a fifth could not be added there by accident either.
      files: ['src/auth/auth.service.ts'],
      rules: { 'no-restricted-syntax': 'off' },
    },
  ],
};
