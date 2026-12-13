module.exports = {
  extends: ['../../.eslintrc.cjs', 'plugin:react/recommended', 'plugin:react-hooks/recommended'],
  settings: { react: { version: 'detect' } },
  env: { browser: true },
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    'react/react-in-jsx-scope': 'off',
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
  },
  overrides: [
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
