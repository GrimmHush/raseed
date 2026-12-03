import Decimal from 'decimal.js';
import type { ImportCell } from './cell';

export type DecimalParse = { ok: true; value: string } | { ok: false };

const FAIL: DecimalParse = { ok: false };
const EASTERN_ZERO = 0x0660; // Arabic-Indic digits
const PERSIAN_ZERO = 0x06f0; // Extended Arabic-Indic digits

function westernDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const c = ch.charCodeAt(0);
    return String(c >= PERSIAN_ZERO ? c - PERSIAN_ZERO : c - EASTERN_ZERO);
  });
}

/** Western or Eastern digits, optional leading '-', optional '.' part, commas only as proper thousands groups. */
const GRAMMAR = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

function finish(plain: string, dp: number): DecimalParse {
  const d = new Decimal(plain);
  if (d.decimalPlaces() > dp) return FAIL;
  return { ok: true, value: d.isZero() ? '0' : d.toFixed() };
}

/**
 * A canonical decimal string, or not ok (D-040). Number cells are rounded to 15 significant digits first
 * so float noise (0.1+0.2) is not an error; text must match the strict grammar. More than `dp` decimals
 * is refused, never rounded.
 */
export function parseImportDecimal(cell: ImportCell, dp: number): DecimalParse {
  if (cell === null) return FAIL;
  if (cell.t === 'n') {
    if (!Number.isFinite(cell.v)) return FAIL;
    return finish(cell.v.toPrecision(15), dp);
  }
  if (cell.t !== 's') return FAIL;
  const text = westernDigits(cell.v.trim());
  if (!GRAMMAR.test(text)) return FAIL;
  return finish(text.replace(/,/g, ''), dp);
}
