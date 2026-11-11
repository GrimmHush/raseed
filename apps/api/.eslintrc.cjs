/**
 * `prisma.auth` is the cross-tenant pre-authentication client (the `raseed_auth`
 * role, docs/DECISIONS.md D-003). It runs outside every tenant policy, so it is the
 * one object here that can see across companies. `PrismaService` is a `@Global()`
 * provider, which puts the field within reach of every module that injects it; this
 * rule is what keeps the four audited call sites in `src/auth/auth.service.ts` the
 * only ones, and it fails the build rather than asking a reviewer to grep.
 *
 * It matches on NAME SHAPE, not on type: `.auth` read off anything whose own name
 * contains "prisma" (`this.prisma.auth`, `prisma.auth`, `prismaService.auth`,
 * `ctx.prisma.auth`). `const { auth } = this.prisma` and `const p = this.prisma;
 * p.auth` are not matched -- see D-003, which states that gap rather than claiming
 * the boundary is airtight.
 */
const CROSS_TENANT_CLIENT = {
  selector:
    "MemberExpression[property.name='auth'][object.property.name=/prisma/i], MemberExpression[property.name='auth'][object.name=/prisma/i]",
  message:
    'prisma.auth is the CROSS-TENANT pre-authentication client (raseed_auth, docs/DECISIONS.md D-003) and bypasses Row Level Security. Only apps/api/src/auth/auth.service.ts may read it. Use this.prisma.db for the request\'s tenant-scoped client, or this.prisma.runInTenant to open one.',
};

module.exports = {
  extends: ['../../.eslintrc.cjs'],
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
    'no-restricted-syntax': ['error', CROSS_TENANT_CLIENT],
  },
  overrides: [
    {
      // CLI script: console output is its interface.
      files: ['prisma/**'],
      rules: { 'no-console': 'off' },
    },
    {
      // The sole legitimate consumer (D-003). Four call sites, each marked and audited.
      files: ['src/auth/auth.service.ts'],
      rules: { 'no-restricted-syntax': 'off' },
    },
  ],
};
