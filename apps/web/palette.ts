import tailwindColors from 'tailwindcss/colors';

/**
 * Every colour of the app, light and dark (M35, D-226): the one place a hex value is written. tailwind.config.ts turns each
 * name into a CSS variable, so a class (`text-ink`, `border-slate-200`) is the same in both themes and only the value changes.
 *
 * `base` is what draws ON a surface: text, borders, rings, outlines, icons. `fill` is what is painted AS a surface, and
 * is read by `bg-*` first. They are one colour in light; in dark a teal word is pale while a teal button stays deep under its white label.
 */
type Colours = Readonly<Record<string, string>>;

const { slate } = tailwindColors;

const LIGHT: Colours = {
  // `card`: every raised panel, dialog and form control. White itself stays white in both themes (a label on a filled button).
  card: '#ffffff', surface: '#f7f8f9', navy: '#0c4a6e',
  // The resting edge of a form control: 3:1 on a card and on the page (WCAG 1.4.11), and no heavier than that.
  line: '#8590a2',
  ink: '#172b4d', 'ink-muted': '#44546f', 'ink-subtle': '#626f86',
  'brand-50': '#f0fdfa', 'brand-100': '#ccfbf1', 'brand-200': '#99f6e4', 'brand-300': '#5eead4', 'brand-400': '#2dd4bf',
  'brand-500': '#14b8a6', 'brand-600': '#0d9488', 'brand-700': '#0f766e', 'brand-800': '#115e59', 'brand-900': '#134e4a', 'brand-950': '#042f2e',
  'success-50': '#f0fdf4', 'success-600': '#16a34a', 'success-700': '#15803d',
  'warning-50': '#fffbeb', 'warning-600': '#d97706', 'warning-700': '#b45309',
  'danger-50': '#fef2f2', 'danger-600': '#dc2626', 'danger-700': '#b91c1c',
  'info-50': '#f0f9ff', 'info-600': '#0284c7', 'info-700': '#0369a1',
  ...Object.fromEntries(Object.entries(slate).map(([step, hex]) => [`slate-${step}`, hex])),
};

/** What dark changes; a name that is not here keeps its light value. */
const DARK_BASE: Colours = {
  card: '#18222d', surface: '#0e151d', navy: '#7dd3fc', line: '#71839a',
  ink: '#e6edf3', 'ink-muted': '#b3c0cd', 'ink-subtle': '#97a6b6',
  'brand-600': '#2dd4bf', 'brand-700': '#5eead4', 'brand-800': '#99f6e4',
  'success-50': '#1d4a30', 'success-600': '#4ade80', 'success-700': '#86efac',
  'warning-50': '#57431a', 'warning-600': '#fbbf24', 'warning-700': '#fcd34d',
  'danger-50': '#5c2529', 'danger-600': '#f87171', 'danger-700': '#fca5a5',
  'info-50': '#1c4561', 'info-600': '#38bdf8', 'info-700': '#7dd3fc',
  'slate-100': '#243240', 'slate-200': '#2c3b4a', 'slate-300': '#3b4d60', 'slate-400': '#5b6f85', 'slate-600': '#b3c0cd',
};
const DARK_FILL: Colours = {
  'brand-50': '#12302f', 'brand-100': '#16403d', 'brand-600': '#2dd4bf', 'brand-700': '#0f766e', 'brand-800': '#0d8278',
  // The toast: lighter than the page it floats over.
  'brand-950': '#0f4a47',
  'success-50': '#12301f', 'success-600': '#4ade80', 'warning-50': '#352a10', 'danger-50': '#321b20', 'danger-600': '#dc2626', 'danger-700': '#c02424', 'info-50': '#112f45',
  'slate-50': '#1e2a36', 'slate-100': '#22303d', 'slate-200': '#2b3a49', 'slate-300': '#374a5d', 'slate-400': '#71839a',
  // Behind a dialog.
  'slate-900': '#020508',
};

export const THEMES = {
  light: { base: LIGHT, fill: LIGHT },
  dark: { base: { ...LIGHT, ...DARK_BASE }, fill: { ...LIGHT, ...DARK_BASE, ...DARK_FILL } },
} as const;
export type ThemeName = keyof typeof THEMES;

/** What a menu, a dialog or a toast floats on. In dark a shadow hardly shows, so a hairline of light is its edge. */
export const RAISED = {
  light: '0 12px 40px rgba(9,30,66,.18)',
  dark: '0 0 0 1px rgba(255,255,255,.1), 0 12px 40px rgba(0,0,0,.6)',
} as const;

/** The names whose fill is its own colour in dark: only these need a second variable. */
export const FILLS: readonly string[] = Object.keys(DARK_FILL);

const channels = (hex: string): string => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(' ');

/** The CSS variables of one theme, as channels so an opacity (`bg-card/60`) still works. */
export function themeVariables(theme: ThemeName): Record<string, string> {
  const { base, fill } = THEMES[theme];
  return Object.fromEntries([
    ...Object.entries(base).map(([name, hex]) => [`--c-${name}`, channels(hex)]),
    ...FILLS.map((name) => [`--f-${name}`, channels(fill[name]!)]),
  ]);
}

type Scale = Record<string, string | Record<string, string>>;

/** `{ 'ink-muted': … }` as Tailwind wants it: `{ ink: { DEFAULT, muted } }`. */
function nested(names: readonly string[], prefix: string): Scale {
  const scale: Record<string, Record<string, string>> = {};
  for (const name of names) {
    const [family = name, step = 'DEFAULT'] = name.split('-');
    scale[family] = { ...scale[family], [step]: `rgb(var(--${prefix}-${name}) / <alpha-value>)` };
  }
  return Object.fromEntries(Object.entries(scale).map(([family, steps]) => [family, Object.keys(steps).join() === 'DEFAULT' ? steps.DEFAULT! : steps]));
}

export const themeColors = nested(Object.keys(LIGHT), 'c');
export const themeFills = nested(FILLS, 'f');
