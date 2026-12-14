const browserFloor = require('../../eslint-browser-floor.cjs');

module.exports = {
  extends: ['../../.eslintrc.cjs', 'plugin:react/recommended', 'plugin:react-hooks/recommended'],
  settings: { react: { version: 'detect' } },
  env: { browser: true },
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    'react/react-in-jsx-scope': 'off',
    // Checklist 10 item 5: React escapes text; nothing writes HTML into the page.
    'react/no-danger': 'error',
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
    // Final review I1 (ruling F-1): no API above the browser floor (D-102).
    ...browserFloor.rules,
  },
  overrides: [
    { files: browserFloor.testFiles, rules: { 'no-restricted-properties': 'off', 'no-restricted-globals': 'off' } },
    {
      // Checklist 06: words in JSX text come from the locale files. Props (aria-label, className) are not
      // checked here, and string literals inside {} are code (keys, separators built in JS). Only
      // punctuation may sit in JSX text as a literal.
      files: ['src/**/*.tsx'],
      excludedFiles: ['src/**/*.test.tsx', 'src/test/**'],
      rules: {
        'react/jsx-no-literals': ['error', {
          noStrings: false,
          ignoreProps: true,
          allowedStrings: ['·', '—', ':', '(', ')', '*', '×'],
        }],
      },
    },
  ],
};
