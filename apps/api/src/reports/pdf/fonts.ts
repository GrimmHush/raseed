import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The bundled font: IBM Plex Sans Arabic 1.1.0, regular and bold, the complete woff2 files from
 * IBM's `@ibm/plex-sans-arabic` package (Arabic and Latin in one file; SIL OFL 1.1, licence in
 * ./fonts/OFL.txt). Read from `__dirname/fonts`, which is `src/reports/pdf/fonts` under ts-jest and
 * `dist/reports/pdf/fonts` in a build (nest-cli.json copies them as assets).
 *
 * Why Plex and not Noto Naskh Arabic (both named in HANDOVER section 2): Naskh draws a letter's dots
 * as separate glyphs, which map to no character in the PDF's ToUnicode table, so a reader that ignores
 * ActualText (pdf.js among them) copies and searches the Arabic with holes. Plex keeps one glyph per
 * letter form. One file for both scripts, so a run of Arabic words is never split by a font switch at
 * each space (D-033).
 *
 * Embedded as base64 data URLs, so a PDF page never loads anything from the network.
 */
export const FONT_FAMILY = 'IBM Plex Sans Arabic';

const FACES: { weight: number; file: string }[] = [
  { weight: 400, file: 'IBMPlexSansArabic-Regular.woff2' },
  { weight: 700, file: 'IBMPlexSansArabic-Bold.woff2' },
];

let css: string | null = null;

/** The `@font-face` rules, read once per process. */
export function fontFaceCss(): string {
  css ??= FACES.map(
    (f) =>
      `@font-face { font-family: '${FONT_FAMILY}'; font-style: normal; font-weight: ${f.weight}; ` +
      `src: url(data:font/woff2;base64,${readFileSync(join(__dirname, 'fonts', f.file)).toString('base64')}) format('woff2'); }`,
  ).join('\n');
  return css;
}

export const FONT_STACK = `'${FONT_FAMILY}', sans-serif`;
