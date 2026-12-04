import { cleanCellText, westernDigits, type ImportCell } from './cell';

const TRUE = new Set(['yes', 'true', '1', 'نعم']);
const FALSE = new Set(['no', 'false', '0', 'لا']);

/** true / false, or null for a value that is neither (an issue). Blank means false (D-040). */
export function parseImportBool(cell: ImportCell): boolean | null {
  if (cell === null) return false;
  if (cell.t === 'n') return cell.v === 1 ? true : cell.v === 0 ? false : null;
  if (cell.t !== 's') return null;
  const text = westernDigits(cleanCellText(cell.v)).toLowerCase();
  if (text === '') return false;
  if (TRUE.has(text)) return true;
  if (FALSE.has(text)) return false;
  return null;
}
