import { cleanCellText, westernDigits, type ImportCell } from './cell';

export type DateParse = { ok: true; day: string } | { ok: false; reason: 'INVALID' | 'AMBIGUOUS' };

const MIN_YEAR = 2000;
const MAX_YEAR = 2099;
const MAX_SERIAL = 2958465;
const INVALID: DateParse = Object.freeze({ ok: false as const, reason: 'INVALID' as const });
const AMBIGUOUS: DateParse = Object.freeze({ ok: false as const, reason: 'AMBIGUOUS' as const });
const DAY_MS = 86_400_000;
// Excel's 1900 system counts from 1899-12-30 once its fictional 1900-02-29 is passed; the 1904 system from 1904-01-01.
const EPOCH_1900 = Date.UTC(1899, 11, 30);
const EPOCH_1904 = Date.UTC(1904, 0, 1);

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** A real calendar day within 2000..2099, or INVALID. */
function ymd(y: number, m: number, d: number): DateParse {
  if (y < MIN_YEAR || y > MAX_YEAR || m < 1 || m > 12 || d < 1) return INVALID;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return INVALID;
  return { ok: true, day: `${pad(y, 4)}-${pad(m)}-${pad(d)}` };
}

function fromSerial(serial: number, date1904: boolean): DateParse {
  if (!Number.isFinite(serial)) return INVALID;
  const whole = Math.floor(serial); // the time part is dropped
  if (whole < 1 || whole > MAX_SERIAL) return INVALID;
  const t = new Date((date1904 ? EPOCH_1904 : EPOCH_1900) + whole * DAY_MS);
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

function fromText(raw: string): DateParse {
  const text = westernDigits(cleanCellText(raw));
  if (!/\d/.test(text)) return INVALID;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return ymd(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dmy = /^(\d{1,2})([/\\.-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(text);
  if (dmy) {
    const year = dmy[4]!.length === 2 ? 2000 + Number(dmy[4]) : Number(dmy[4]);
    return ymd(year, Number(dmy[3]), Number(dmy[1]));
  }
  // Digits and separators only, in a shape we do not read (repeated or mixed separators, extra parts,
  // a bare number): the writer's intent cannot be known, so it is flagged, never guessed.
  if (/^[\d/\\.\-\s]+$/.test(text)) return AMBIGUOUS;
  return INVALID;
}

/** Day-first only; no Date-constructor fallback (D-040). Blank, formula and unknown shapes are INVALID. */
export function parseImportDate(cell: ImportCell, opts: { date1904: boolean }): DateParse {
  if (cell === null) return INVALID;
  switch (cell.t) {
    case 'd': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell.v);
      return m ? ymd(Number(m[1]), Number(m[2]), Number(m[3])) : INVALID;
    }
    case 'n':
      return fromSerial(cell.v, opts.date1904);
    case 's':
      return fromText(cell.v);
    default:
      return INVALID;
  }
}
