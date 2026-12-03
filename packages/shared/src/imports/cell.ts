/**
 * A worksheet cell after the reader has normalised it (D-040, A1). JSON-safe, so the upload, the
 * commit and a re-uploaded issue report all parse identical input.
 *
 * - `s` text (rich text already joined), `n` a number, `d` a Date-typed cell as its UTC calendar day
 *   (the reader converts exceljs Date objects: a Date cell is never shifted by the server's zone),
 *   `f` a formula (its cached result is never trusted), `null` an empty cell.
 */
export type ImportCell =
  | { t: 's'; v: string }
  | { t: 'n'; v: number }
  | { t: 'd'; v: string }
  | { t: 'f' }
  | null;

/** Eastern Arabic and Persian digits to Western; every other character is untouched. */
export function westernDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const c = ch.charCodeAt(0);
    return String(c >= 0x06f0 ? c - 0x06f0 : c - 0x0660);
  });
}

/** Invisible direction marks (LRM, RLM, embeddings, isolates) are dropped and NBSP is a space; the rest is trimmed. */
export function cleanCellText(text: string): string {
  return text
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
}
