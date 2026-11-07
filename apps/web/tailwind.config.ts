import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        // One stack for both languages: the Arabic face carries Arabic
        // glyphs, the Latin face everything else, so no font switch is needed
        // when the UI language changes mid-sentence (item codes stay Latin).
        sans: ['"IBM Plex Sans"', '"IBM Plex Sans Arabic"', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: { 50: '#f0fdfa', 500: '#14b8a6', 600: '#0d9488', 700: '#0f766e', 900: '#134e4a' },
      },
    },
  },
  plugins: [],
} satisfies Config;
