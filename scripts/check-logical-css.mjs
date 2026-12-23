#!/usr/bin/env node
import { readFile, glob } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Utilities that only exist with a value suffix (ml-4, left-0). A bare "left"
// is ordinary prose, so these must be followed by -<value>.
const VALUE_REQUIRED = ['ml', 'mr', 'pl', 'pr', 'left', 'right'];
// Utilities that are valid bare (border-l) or with a value (border-l-2).
const BARE_OR_VALUE = [
  'border-l', 'border-r',
  'rounded-l', 'rounded-r', 'rounded-tl', 'rounded-tr', 'rounded-bl', 'rounded-br',
];
const EXACT = ['text-left', 'text-right', 'float-left', 'float-right', 'clear-left', 'clear-right'];

// A utility token is delimited by a word boundary on the left and either a
// hyphen-value or the token end on the right. The leading (?<![\w-]) stops
// `small-gap` matching `ml`, `html-right-pane` matching `right` and
// `--left-x` (CSS custom property) matching `left`. One optional leading `-`
// is consumed so negative utilities (-ml-4) are reported with their sign;
// in `--left-x` the first `-` is followed by `-`, not a prefix, so it fails.
const VALUE = '[\\w./[\\]%-]+';
const pattern = new RegExp(
  `(?<![\\w-])-?(?:(?:${VALUE_REQUIRED.join('|')})-${VALUE}|(?:${BARE_OR_VALUE.join('|')})(?:-${VALUE})?|${EXACT.join('|')})(?![\\w-])`,
  'g',
);

// Recall extensions. Each of these breaks silently in RTL, so the gate must
// catch them; the logical-css-ignore escape hatch covers genuine exceptions.
const GAP_HINT =
  'use flex/grid with gap-* instead (space-x/divide-x put the margin or border on the wrong side in RTL)';
const MOTION_HINT = 'give it an rtl: counterpart and mark the line logical-css-ignore: <reason>, or move it along Y';
const EXTRA_RULES = [
  // Tailwind utilities with direction baked in.
  { re: /(?<![\w-])-?(?:space-x|divide-x)(?:-[\w./[\]%-]+)?(?![\w-])/g, hint: GAP_HINT },
  { re: /(?<![\w-])-?(?:translate-x|scroll-m[lr]|scroll-p[lr])-[\w./[\]%-]+(?![\w-])/g },
  { re: /(?<![\w-])(?:origin|object)-(?:(?:top|bottom)-)?(?:left|right)(?![\w-])/g },
  { re: /(?<![\w-])bg-gradient-to-(?:t|b)?[lr](?![\w-])/g },
  // Raw CSS (.css files and <style> blocks).
  { re: /(?<![\w-])(?:margin|padding|scroll-margin|scroll-padding)-(?:left|right)\s*:/g },
  { re: /(?<![\w-])border-(?:left|right)(?:-[a-z]+)?\s*:/g },
  { re: /(?<![\w-])border-(?:top|bottom)-(?:left|right)-radius\s*:/g },
  { re: /(?<![\w-])(?:text-align|float|clear)\s*:\s*(?:left|right)\b/g },
  // Inline style props, camelCase.
  { re: /\b(?:margin|padding|scrollMargin|scrollPadding)(?:Left|Right)\s*:/g },
  { re: /\bborder(?:Left|Right)(?:Width|Color|Style)?\s*:/g },
  { re: /\bborder(?:Top|Bottom)(?:Left|Right)Radius\s*:/g },
  { re: /\b(?:textAlign|float|clear)\s*:\s*['"](?:left|right)['"]/g },
  // Physical offsets: `left: 0`, `right: 4px`, `left: auto`.
  { re: /(?<![\w-])(?:left|right)\s*:\s*['"]?(?:-?\d|auto\b|var\(|calc\()/g },
  // Horizontal motion (M28, checklist 06): a slide or a keyframe along X runs the wrong way in one of the two languages.
  { re: /\btranslateX\s*\(/g, hint: MOTION_HINT },
  { re: /\btranslate(?:3d)?\s*\((?!\s*0(?:px|%|rem)?\s*[,)])\s*(?:[-+.\d]|var\(|calc\()[^)]*\)/g, hint: MOTION_HINT },
  { re: /(?<![\w-])(?:animate-)?slide-(?:in|out)-(?:from-|to-)?(?:left|right)(?![\w])/g, hint: MOTION_HINT },
  // Hardcoded direction.
  { re: /\bdir\s*=\s*\{?\s*['"]ltr['"]/g },
];

export function findPhysicalUtilities(file, source) {
  const hits = [];
  source.split('\n').forEach((text, index) => {
    if (text.includes('logical-css-ignore')) return;
    for (const match of text.matchAll(pattern)) {
      hits.push({ file, line: index + 1, utility: match[0] });
    }
    for (const { re, hint } of EXTRA_RULES) {
      for (const match of text.matchAll(re)) {
        hits.push({ file, line: index + 1, utility: match[0].trim(), ...(hint ? { hint } : {}) });
      }
    }
  });
  return hits;
}

// Scanned: app code, plus any stylesheet or HTML in the web app (index.html,
// stray .css outside src) and the Tailwind config (keyframes). Dependencies and build output are skipped.
const SCAN = ['apps/web/src/**/*.{ts,tsx,css}', 'apps/web/**/*.{css,html}', 'apps/web/tailwind.config.ts'];
const skip = (entry) =>
  /(^|[\\/])(node_modules|dist|dev-dist)([\\/]|$)/.test(typeof entry === 'string' ? entry : entry.name);

async function main() {
  const all = [];
  const files = new Set();
  for await (const file of glob(SCAN, { exclude: skip })) files.add(file);
  for (const file of [...files].sort()) {
    all.push(...findPhysicalUtilities(file, await readFile(file, 'utf8')));
  }
  if (all.length === 0) {
    console.log('logical-css: ok');
    return;
  }
  console.error('Physical-direction CSS found. HANDOVER section 12 requires logical utilities.');
  for (const h of all) console.error(`  ${h.file}:${h.line}  ${h.utility}${h.hint ? `  -> ${h.hint}` : ''}`);
  console.error('\nUse ms-/me-/ps-/pe-/start-/end-/text-start/text-end instead.');
  console.error('If a case is genuinely direction-agnostic, add: // logical-css-ignore: <reason>');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
