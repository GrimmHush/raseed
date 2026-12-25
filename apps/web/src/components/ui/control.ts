/**
 * The resting border of every form control: Input, SelectField, and the raw textareas and selects that do not use
 * them. The border is what identifies a field, so it must reach 3:1 against white and the page background (WCAG
 * 1.4.11, ruling R30); contrast.test.ts judges this very class. A button is identified by its text and keeps its own
 * lighter border.
 */
export const CONTROL_BORDER = 'border-line';

/** Focus on a control: its border turns teal, 2px in all, inside a soft halo (`shadow-focus`). */
export const CONTROL_FOCUS = 'outline-none focus-visible:border-brand-600 focus-visible:shadow-focus';

/** The whole look of a raw textarea or select, so one that does not use Input or SelectField matches them. */
export const CONTROL = `rounded-control border ${CONTROL_BORDER} bg-white px-3.5 py-2.5 text-start text-base transition duration-150 hover:border-ink-subtle ${CONTROL_FOCUS}`;
