// apps/web lint (ESLint 9 flat config, docs/DECISIONS.md D-164). The shared rules are in ../../eslint-shared.cjs;
// globs here resolve against this directory. apps/api/test/lint-guards.test.ts pins the browser floor and
// react/jsx-no-literals from both sides.
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import shared from '../../eslint-shared.cjs';

const { baseConfig, browserFloor, TS_FILES, TYPED_PROMISE_RULES } = shared;

/** The root .ts files the tsconfig includes: build and server config, run by Node, not the browser. */
const NODE_FILES = ['vite.config.ts', 'security-headers.ts', 'sentry-dsn.ts', 'tailwind.config.ts',
  'security-headers.test.ts', 'security-txt.test.ts', 'sentry-dsn.test.ts', 'vitest.config.ts'];

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname, globals: globals.browser }),
  { files: NODE_FILES, languageOptions: { globals: globals.node } },
  { files: TS_FILES, rules: TYPED_PROMISE_RULES },
  {
    ...react.configs.flat.recommended,
    files: ['src/**/*.tsx', 'src/**/*.ts'],
    settings: { react: { version: 'detect' } },
  },
  {
    files: ['src/**/*.tsx', 'src/**/*.ts'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react/react-in-jsx-scope': 'off',
      // Checklist 10 item 5: React escapes text; nothing writes HTML into the page.
      'react/no-danger': 'error',
    },
  },
  // Final review I1 (ruling F-1): no API above the browser floor (D-102). Tests run in Node and are exempt.
  ...browserFloor(),
  {
    // M19 T7 (checklist 19, "Offline data layer isolated"): the IndexedDB store (Dexie) is reached only through
    // src/offline. Components and hooks use that module's functions (watchReference, readStoredDeviceId, ...); a type
    // import from offline/db is fine. Add further import bans here (flat config replaces a rule's options per block).
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/offline/**', 'src/**/*.test.ts', 'src/**/*.test.tsx', 'src/test/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', {
        paths: [{
          name: 'dexie',
          allowTypeImports: false,
          message: 'The offline store is reached only through src/offline (M19 T7): add a function there and call it.',
        }],
        patterns: [{
          group: ['**/offline/db', '**/offline/db.*', '**/offline/db/**'],
          allowTypeImports: true,
          message: 'The offline store is reached only through src/offline (M19 T7): add a function there and call it. A type import is fine.',
        }],
      }],
    },
  },
  {
    // Checklist 06: words in JSX text come from the locale files. Props (aria-label, className) are not
    // checked here, and string literals inside {} are code (keys, separators built in JS). Only
    // punctuation may sit in JSX text as a literal.
    files: ['src/**/*.tsx'],
    ignores: ['src/**/*.test.tsx', 'src/test/**'],
    rules: {
      'react/jsx-no-literals': ['error', {
        noStrings: false,
        ignoreProps: true,
        allowedStrings: ['·', '—', ':', '(', ')', '*', '×'],
      }],
    },
  },
  {
    // Checklists 02 and 19 (audit-19 row 20, M18): static accessibility checks on the components. e2e/a11y.spec.ts
    // (axe) stays the runtime check.
    ...jsxA11y.flatConfigs.recommended,
    files: ['src/**/*.tsx'],
  },
];
