module.exports = {
  extends: ['../.eslintrc.cjs'],
  parserOptions: { project: ['../tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    // A forgotten `await` on a Playwright call is the classic silent failure.
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
  },
  overrides: [
    {
      // node:test's top-level `test()` returns a promise the runner tracks itself.
      files: ['*.test.ts'],
      rules: { '@typescript-eslint/no-floating-promises': 'off' },
    },
  ],
};
