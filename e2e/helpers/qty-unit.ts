/**
 * The text the app renders for a quantity with its unit (`formatQtyUnit` in @raseed/shared): the
 * figure, a no-break space, then the unit isolated in FSI ... PDI. Spelled out so a spec
 * states the exact characters it expects; Playwright folds the no-break space like any space.
 */
export const qtyUnit = (figure: string, unit: string): string => `${figure}\u00A0\u2068${unit}\u2069`;
