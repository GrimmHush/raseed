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
        // The resting edge of a form control: 3:1 on white and on the page (WCAG 1.4.11), and no heavier than that.
        line: '#8590a2',
        ink: { DEFAULT: '#172b4d', muted: '#44546f', subtle: '#626f86' },
        success: { 50: '#f0fdf4', 600: '#16a34a', 700: '#15803d' },
        warning: { 50: '#fffbeb', 600: '#d97706', 700: '#b45309' },
        danger: { 50: '#fef2f2', 600: '#dc2626', 700: '#b91c1c' },
        info: { 50: '#f0f9ff', 600: '#0284c7', 700: '#0369a1' },
      },
      borderRadius: { card: '20px', control: '12px' },
      boxShadow: {
        card: '0 1px 2px rgba(9,30,66,.05)',
        raised: '0 12px 40px rgba(9,30,66,.18)',
        // The rest of the window, dimmed round the thing a walkthrough step is about.
        spotlight: '0 0 0 200vmax rgba(9,30,66,.55)',
        // With the control's own 1px border: a 2px teal edge, then a halo.
        focus: '0 0 0 1px #0d9488, 0 0 0 5px rgba(13,148,136,.16)',
      },
      // M32 ruling 4: motion moves or scales, never fades text, so words keep their contrast on every frame (an axe scan
      // may land on any of them). `from` only: the resting state is the element's own, so with motion off nothing is lost.
      keyframes: {
        rise: { from: { transform: 'translateY(0.75rem) scale(0.98)' } },
        // From the corner of the button that opened it (the element sets its own origin).
        unfold: { from: { transform: 'scale(0.94) translateY(-0.375rem)' } },
        settle: { from: { transform: 'translateY(-0.25rem)' } },
        sheet: { from: { transform: 'translateY(100%)' } },
        pop: { from: { transform: 'scale(0.4)' }, '60%': { transform: 'scale(1.12)' } },
        draw: { from: { strokeDashoffset: '1' } },
      },
      animation: {
        rise: 'rise 200ms cubic-bezier(.2,.8,.2,1)',
        unfold: 'unfold 180ms cubic-bezier(.2,.8,.2,1)',
        settle: 'settle 150ms ease-out',
        sheet: 'sheet 240ms cubic-bezier(.2,.8,.2,1)',
        pop: 'pop 220ms ease-out',
        draw: 'draw 320ms 80ms ease-out backwards',
      },
    },
  },
  plugins: [
    // coarse:min-h-11 grows a compact control to the 44px touch target on a touch screen only.
    plugin(({ addVariant }) => addVariant('coarse', '@media (pointer: coarse)')),
  ],
} satisfies Config;
