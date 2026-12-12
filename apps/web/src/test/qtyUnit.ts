/**
 * What `formatQtyUnit` renders for a figure that is already formatted: a narrow no-break space
 * (U+202F), then the unit isolated in FSI ... PDI (U+2068 / U+2069). Spelled out here rather than
 * calling formatQtyUnit, so a screen test states the exact characters it expects.
 *
 * `qu` is the raw text (`textContent`, an announcement, a clipboard summary). `quN` is the same text
 * after Testing Library's default whitespace normalisation, which turns the narrow no-break space
 * into a plain space: use it with a string `getByText`.
 */
export const qu = (figure: string, unit: string): string => `${figure}\u202F\u2068${unit}\u2069`;
export const quN = (figure: string, unit: string): string => `${figure} \u2068${unit}\u2069`;
