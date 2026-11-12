/**
 * The cross-tenant client ban lives in the ROOT config, not here: this file covers only
 * `apps/api`, and `pnpm lint` also lints `e2e/` and `playwright.config.ts` with the root
 * config, where a plain `p.unsafeCrossTenantAuth` therefore went unseen. A Playwright
 * fixture importing PrismaService to seed data is a realistic thing to write, so the ban
 * has to load everywhere the repo lints. The sole legitimate consumer is exempted below.
 */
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
