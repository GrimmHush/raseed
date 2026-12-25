// Generates the PWA icons referenced by the manifest in vite.config.ts, and public/favicon.ico (M21 Task 8).
// Run: node apps/web/scripts/make-icons.mjs
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../public/icons/', import.meta.url));
const BRAND = '#0f766e';
const WHITE = '#ffffff';
const MIST = '#99f6e4'; // brand-200
const INK = '#042f2e'; // brand-950

// D-214: the logo is the two words one above the other, set to the same width: "Raseed" semibold, "Stock" light. The
// letters are outlines of IBM Plex Sans (OFL), taken once at weights 600 and 300, so no machine's fonts change them.
// Each entry is a path (y down, baseline at 0, 1000 units to the em) and its bounds [left, top, right, bottom].
const WORDS = JSON.parse(readFileSync(new URL('./wordmark.json', import.meta.url), 'utf8'));

function place({ d, bounds }, x, baseline, scale, fill) {
  return `<path fill="${fill}" transform="translate(${(x - bounds[0] * scale).toFixed(2)} ${baseline.toFixed(2)}) scale(${scale.toFixed(5)})" d="${d}"/>`;
}

const inkWidth = ({ bounds }) => bounds[2] - bounds[0];

/** The two words as a block `width` wide with its top left corner at x, y. Returns the markup and the block's height. */
function lockup(x, y, width, top, bottom) {
  const s1 = width / inkWidth(WORDS.raseed);
  const s2 = width / inkWidth(WORDS.stock);
  const h1 = -WORDS.raseed.bounds[1] * s1;
  const h2 = -WORDS.stock.bounds[1] * s2;
  const gap = width * 0.105;
  return {
    height: h1 + gap + h2,
    markup: place(WORDS.raseed, x, y + h1, s1, top) + place(WORDS.stock, x, y + h1 + gap + h2, s2, bottom),
  };
}

// `share` is the wordmark's width as a fraction of the canvas. Maskable icons may be cropped to a circle by the OS, so
// theirs sits inside the central safe zone; the plain icons can use more of the space.
function svg(size, share) {
  const width = size * share;
  const { height } = lockup(0, 0, width, WHITE, MIST);
  const { markup } = lockup((size - width) / 2, (size - height) / 2, width, WHITE, MIST);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${BRAND}"/>${markup}</svg>`,
  );
}

/**
 * A browser tab draws the icon 16 px wide, where two words are a smudge: their first letters, "RS", on a rounded tile, in
 * the logo's two colours. Both are semibold: the logo's light S would vanish at that size.
 */
function tabSvg(size) {
  const { tabR, tabS } = WORDS;
  const between = 34; // font units: the letters stay apart at 16 px
  const units = inkWidth(tabR) + between + inkWidth(tabS);
  const scale = (size * 0.84) / units;
  const x = (size - units * scale) / 2;
  const baseline = (size - tabR.bounds[1] * scale) / 2;
  const letters = place(tabR, x, baseline, scale, WHITE) + place(tabS, x + (inkWidth(tabR) + between) * scale, baseline, scale, MIST);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" rx="${size * 0.22}" fill="${BRAND}"/>${letters}</svg>`,
  );
}

/** The wordmark alone, for the app and the website: on the dark frame, and on a light page. */
function logoFile(top, bottom) {
  const { height, markup } = lockup(0, 0, 120, top, bottom);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 ${height.toFixed(2)}">${markup}</svg>\n`;
}

const targets = [
  { file: 'icon-192.png', size: 192, share: 0.74 },
  { file: 'icon-512.png', size: 512, share: 0.74 },
  { file: 'apple-touch-icon.png', size: 180, share: 0.74 },
  { file: 'icon-512-maskable.png', size: 512, share: 0.58 },
];

await mkdir(OUT, { recursive: true });
for (const { file, size, share } of targets) {
  await sharp(svg(size, share)).png().toFile(OUT + file);
  console.log('wrote', file);
}

await sharp(tabSvg(96)).png().toFile(`${OUT}icon-tab.png`);
await writeFile(`${OUT}logo-on-dark.svg`, logoFile(WHITE, MIST));
await writeFile(`${OUT}logo-on-light.svg`, logoFile(INK, BRAND));
console.log('wrote icon-tab.png, logo-on-dark.svg, logo-on-light.svg');

// favicon.ico (M21 Task 8): browsers ask for /favicon.ico whatever the <link rel="icon"> says. A real ICO file holding
// 16, 32 and 48 px PNG images (PNG-in-ICO, read by every browser in the floor). Caddy serves it as a plain file and
// the service worker neither precaches it nor answers it with the shell (vite.config.ts).
const FAVICON_SIZES = [16, 32, 48];
const images = await Promise.all(FAVICON_SIZES.map((size) => sharp(tabSvg(size)).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type 1: icon
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((png, i) => {
  const entry = 6 + 16 * i;
  header.writeUInt8(FAVICON_SIZES[i], entry); // width (0 would mean 256)
  header.writeUInt8(FAVICON_SIZES[i], entry + 1); // height
  header.writeUInt8(0, entry + 2); // no palette
  header.writeUInt8(0, entry + 3); // reserved
  header.writeUInt16LE(1, entry + 4); // colour planes
  header.writeUInt16LE(32, entry + 6); // bits per pixel
  header.writeUInt32LE(png.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += png.length;
});
await writeFile(fileURLToPath(new URL('../public/favicon.ico', import.meta.url)), Buffer.concat([header, ...images]));
console.log('wrote favicon.ico');
