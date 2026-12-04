// Generates the PWA icons referenced by the manifest in vite.config.ts.
// Run: node apps/web/scripts/make-icons.mjs
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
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
