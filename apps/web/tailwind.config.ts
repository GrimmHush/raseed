import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        // One stack for both languages: the Arabic face carries Arabic
        // glyphs, the Latin face everything else, so no font switch is needed
        // when the UI language changes mid-sentence (item codes stay Latin).
        sans: [
          '"IBM Plex Sans"',
          '"IBM Plex Sans Arabic"',
          // Metric-matched local Arial, shown until Plex loads (index.css); each limited to its script.
          '"IBM Plex Sans Fallback"',
          '"IBM Plex Sans Arabic Fallback"',
          'system-ui',
          'sans-serif',
        ],
      },
      // md: 15px, the body size of tables, nav links and subtitles (Tailwind's sm is 14px, base 16px).
      fontSize: { md: ['0.9375rem', { lineHeight: '1.5rem' }] },
      colors: {
        brand: {
          50: '#f0fdfa', 100: '#ccfbf1', 200: '#99f6e4', 300: '#5eead4', 400: '#2dd4bf',
          500: '#14b8a6', 600: '#0d9488', 700: '#0f766e', 800: '#115e59', 900: '#134e4a', 950: '#042f2e',
        },
        navy: '#0c4a6e',
        surface: '#f7f8f9',
        ink: { DEFAULT: '#172b4d', muted: '#44546f', subtle: '#626f86' },
        success: { 50: '#f0fdf4', 600: '#16a34a', 700: '#15803d' },
        warning: { 50: '#fffbeb', 600: '#d97706', 700: '#b45309' },
        danger: { 50: '#fef2f2', 600: '#dc2626', 700: '#b91c1c' },
        info: { 50: '#f0f9ff', 600: '#0284c7', 700: '#0369a1' },
      },
      borderRadius: { card: '12px', control: '8px' },
      boxShadow: {
        card: '0 1px 2px rgba(9,30,66,.12)',
        raised: '0 8px 24px rgba(9,30,66,.18)',
      },
      backgroundImage: { 'brand-gradient': 'linear-gradient(135deg,#0f766e,#0c4a6e)' },
    },
  },
  plugins: [
    // coarse:min-h-11 grows a compact control to the 44px touch target on a touch screen only.
    plugin(({ addVariant }) => addVariant('coarse', '@media (pointer: coarse)')),
  ],
} satisfies Config;
