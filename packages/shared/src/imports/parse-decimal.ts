import Decimal from 'decimal.js';
import { cleanCellText, westernDigits, type ImportCell } from './cell';

export type DecimalParse = { ok: true; value: string } | { ok: false };

const FAIL: DecimalParse = Object.freeze({ ok: false as const });
/** Western or Eastern digits, optional leading '-', optional '.' part, commas only as proper thousands groups (no leading zero). */
const GRAMMAR = /^-?([1-9]\d{0,2}(,\d{3})+|\d+)(\.\d+)?$/;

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
  const text = westernDigits(cleanCellText(cell.v));
  if (!GRAMMAR.test(text)) return FAIL;
  return finish(text.replace(/,/g, ''), dp);
}
