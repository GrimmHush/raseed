/**
 * Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) digits to Western, and the Arabic decimal
 * separator (U+066B) to a point. An Arabic phone keyboard types these; section 12's Western-digits rule is about what
 * is displayed, and rejecting what a user typed would leave them unable to enter a quantity. Each character maps to
 * one character, so the caret does not move. Idempotent.
 */
export function westernDigits(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.');
}
