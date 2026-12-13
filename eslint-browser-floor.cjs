/**
 * The browser floor (docs/DECISIONS.md D-102; ruling M13-d, F-1, F-2): Chrome/Edge 92, Firefox 98, Safari and iOS
 * 15.4, Samsung Internet 16. esbuild lowers SYNTAX to `build.target`; it never polyfills a library call, so a newer
 * API ships as is and throws a TypeError on the floor (final review I1: Object.hasOwn, Chrome 93, crashed the item
 * card and /transfers on Chrome 92). This guard fails the lint for the APIs above the floor most likely to be
 * reached for. It is syntactic: it sees the name where it is written, not an alias.
 *
 * Shared by apps/web and packages/shared (whose code runs in the browser). Tests run in Node and are exempt there.
 * Raise an entry only when the floor in vite.config.ts, browserslist and pwaConfig.test.ts moves above it.
 */
const ABOVE_FLOOR = 'is above the browser floor (D-102)';

module.exports = {
  rules: {
    'no-restricted-properties': ['error',
      { object: 'Object', property: 'hasOwn', message: `Object.hasOwn (Chrome 93) ${ABOVE_FLOOR}. Use Object.prototype.hasOwnProperty.call(obj, key).` },
      { object: 'Object', property: 'groupBy', message: `Object.groupBy (Chrome 117) ${ABOVE_FLOOR}.` },
      { object: 'Map', property: 'groupBy', message: `Map.groupBy (Chrome 117) ${ABOVE_FLOOR}.` },
      { object: 'Promise', property: 'withResolvers', message: `Promise.withResolvers (Chrome 119) ${ABOVE_FLOOR}.` },
      { object: 'Array', property: 'fromAsync', message: `Array.fromAsync (Chrome 121) ${ABOVE_FLOOR}.` },
      { object: 'AbortSignal', property: 'timeout', message: `AbortSignal.timeout (Chrome 103, Safari 16) ${ABOVE_FLOOR}. Use withTimeout (api/client.ts).` },
      { object: 'AbortSignal', property: 'any', message: `AbortSignal.any (Chrome 116) ${ABOVE_FLOOR}.` },
      { object: 'window', property: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
      { object: 'globalThis', property: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
      { object: 'self', property: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
      // On any object: the ES2023 array methods.
      { property: 'findLast', message: `Array.prototype.findLast (Chrome 97) ${ABOVE_FLOOR}.` },
      { property: 'findLastIndex', message: `Array.prototype.findLastIndex (Chrome 97) ${ABOVE_FLOOR}.` },
      { property: 'toSorted', message: `Array.prototype.toSorted (Chrome 110) ${ABOVE_FLOOR}. Copy, then sort.` },
      { property: 'toReversed', message: `Array.prototype.toReversed (Chrome 110) ${ABOVE_FLOOR}.` },
      { property: 'toSpliced', message: `Array.prototype.toSpliced (Chrome 110) ${ABOVE_FLOOR}.` },
    ],
    'no-restricted-globals': ['error',
      { name: 'structuredClone', message: `structuredClone (Chrome 98) ${ABOVE_FLOOR}.` },
    ],
  },
  /** Files that run in Node (vitest), not in the browser. */
  testFiles: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/test/**'],
};
