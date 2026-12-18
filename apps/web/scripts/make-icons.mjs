// Generates the PWA icons referenced by the manifest in vite.config.ts, and public/favicon.ico (M21 Task 8).
// Run: node apps/web/scripts/make-icons.mjs
import sharp from 'sharp';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../public/icons/', import.meta.url));
const BRAND = '#0f766e';
// "Raseed" in Arabic, written as escapes so no editor or shell can corrupt it.
const WORDMARK = 'رصيد';

// `scale` is the glyph size as a fraction of the canvas. Maskable icons may be
// cropped to a circle by the OS, so the glyph must sit inside the central safe
// zone (~60% of the canvas); the plain icons can use more of the space.
function svg(size, scale) {
  const fontSize = Math.round(size * scale);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="${BRAND}"/>
  <text x="50%" y="50%" text-anchor="middle" dominant-baseline="central"
        font-family="'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, Arial, sans-serif"
        font-weight="700" font-size="${fontSize}" fill="#ffffff"
        direction="rtl" unicode-bidi="embed">${WORDMARK}</text>
</svg>`,
  );
}

const targets = [
  { file: 'icon-192.png', size: 192, scale: 0.42 },
  { file: 'icon-512.png', size: 512, scale: 0.42 },
  { file: 'apple-touch-icon.png', size: 180, scale: 0.42 },
  { file: 'icon-512-maskable.png', size: 512, scale: 0.26 },
];

await mkdir(OUT, { recursive: true });
for (const { file, size, scale } of targets) {
  await sharp(svg(size, scale)).png().toFile(OUT + file);
  console.log('wrote', file);
}

// favicon.ico (M21 Task 8): browsers ask for /favicon.ico whatever the <link rel="icon"> says. A real ICO file holding
// 16, 32 and 48 px PNG images (PNG-in-ICO, read by every browser in the floor). Caddy serves it as a plain file and
// the service worker neither precaches it nor answers it with the shell (vite.config.ts).
const FAVICON_SIZES = [16, 32, 48];
const images = await Promise.all(FAVICON_SIZES.map((size) => sharp(svg(size, 0.42)).png().toBuffer()));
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
