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
