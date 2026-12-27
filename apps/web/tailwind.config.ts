import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';
import { RAISED, themeColors, themeFills, themeVariables } from './palette';

export default {
  // Set on <html> by theme/themeStore.ts, and before the first paint by public/locale-boot.js.
  // On a screen only, like the dark values: paper is light.
  darkMode: ['variant', '@media screen { &:is([data-theme="dark"] *) }'],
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
      // Every colour is a CSS variable with a light and a dark value (palette.ts); `bg-*` has values of its own in dark.
      colors: themeColors,
      backgroundColor: themeFills,
      // The gap between a button and its focus ring is the panel it sits on.
      ringOffsetColor: { DEFAULT: 'rgb(var(--c-card))' },
      borderRadius: { card: '20px', control: '12px' },
      boxShadow: {
        card: '0 1px 2px rgba(9,30,66,.05)',
        raised: 'var(--shadow-raised)',
        // The rest of the window, dimmed round the thing a walkthrough step is about.
        spotlight: '0 0 0 200vmax rgba(9,30,66,.55)',
        // With the control's own 1px border: a 2px teal edge, then a halo.
        focus: '0 0 0 1px rgb(var(--c-brand-600)), 0 0 0 5px rgb(var(--c-brand-600) / .16)',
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
        // For a placeholder, which holds no words: ruling 4 is about text.
        appear: { from: { opacity: '0' } },
      },
      animation: {
        rise: 'rise 200ms cubic-bezier(.2,.8,.2,1)',
        unfold: 'unfold 180ms cubic-bezier(.2,.8,.2,1)',
        settle: 'settle 150ms ease-out',
        sheet: 'sheet 240ms cubic-bezier(.2,.8,.2,1)',
        pop: 'pop 220ms ease-out',
        draw: 'draw 320ms 80ms ease-out backwards',
        appear: 'appear 150ms 180ms ease-out backwards',
      },
    },
  },
  plugins: [
    // Paper is always light: the dark values are for a screen.
    plugin(({ addBase }) => addBase({
      ':root': { ...themeVariables('light'), '--shadow-raised': RAISED.light, colorScheme: 'light' },
      '@media screen': { ':root[data-theme="dark"]': { ...themeVariables('dark'), '--shadow-raised': RAISED.dark, colorScheme: 'dark' } },
    })),
    // coarse:min-h-11 grows a compact control to the 44px touch target on a touch screen only.
    plugin(({ addVariant }) => addVariant('coarse', '@media (pointer: coarse)')),
  ],
} satisfies Config;
