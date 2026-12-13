/**
 * The resting border of every form control: Input, SelectField, and the raw textareas and selects that do not use
 * them. The border is what identifies a field, so it must reach 3:1 against white and the page background (WCAG
 * 1.4.11, ruling R30); contrast.test.ts judges this very class. A button is identified by its text and keeps its own
 * lighter border.
 */
export const CONTROL_BORDER = 'border-slate-500';
