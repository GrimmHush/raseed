// packages/shared lint (ESLint 9 flat config, docs/DECISIONS.md D-164). The shared rules are in
// ../../eslint-shared.cjs; globs here resolve against this directory (so its `src/money.ts` is this package's).
import globals from 'globals';
import shared from '../../eslint-shared.cjs';

const { baseConfig, browserFloor, TS_FILES, TYPED_PROMISE_RULES } = shared;

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname, globals: globals.node }),
  { files: TS_FILES, rules: TYPED_PROMISE_RULES },
  // Final review I1 (ruling F-1): this code runs in the browser too; no API above its floor (D-102). Tests are exempt.
  ...browserFloor(),
];
