// Root lint (`pnpm lint:root`: e2e/ and the Playwright configs), ESLint 9 flat config, docs/DECISIONS.md D-164.
// Each package (apps/api, apps/web, packages/shared) has its own eslint.config.mjs; ESLint uses the one nearest
// the directory it runs in. The shared rules, the cross-tenant ban included, are in eslint-shared.cjs.
import globals from 'globals';
import shared from './eslint-shared.cjs';

const { baseConfig } = shared;

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname, globals: globals.node }),
  { ignores: ['apps/**', 'packages/**'] },
  {
    // A forgotten `await` on a Playwright call is the classic silent failure.
    files: ['e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    // node:test's top-level `test()` returns a promise the runner tracks itself.
    files: ['e2e/**/*.test.ts'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
];
