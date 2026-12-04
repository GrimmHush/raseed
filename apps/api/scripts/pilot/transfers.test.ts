import ExcelJS from 'exceljs';
import { bestMatch, parseTransfers, tokens } from './transfers';

const REF = { file: 'INTERSITE SHEETS UPDATE 30 JULY 2026.xlsx', sheet: 'Sheet1' };

/** Two blocks side by side, laid out as the inter-site workbook is: dates in row 1, titles in row 2, headers in row 3. */
function intersite(): ExcelJS.Worksheet {
  const ws = new ExcelJS.Workbook().addWorksheet('Sheet1');
  const put = (address: string, value: ExcelJS.CellValue) => {
    ws.getCell(address).value = value;
  };
  put('C1', '30/07/2026');
  // Block 1, B..G, title over DATE..UNIT with the doubled space.
  for (const c of ['C', 'D', 'E', 'F']) put(`${c}2`, 'FROM  ALDER TO BIRCH');
  ['NO', 'DATE', 'ITEM', 'QUATITY', 'UNIT', 'PAGE'].forEach((h, i) => put(`${String.fromCharCode(66 + i)}3`, h));
  put('B4', 1);
  put('C4', new Date(Date.UTC(2024, 10, 4)));
  put('D4', 'VINYL PLANK');
  put('E4', 23);
  put('F4', 'BOX');
  put('G4', 'P 16');
  put('B5', 2);
  put('C5', '27/3/24');
  put('D5', 'STEEL  y10');
  put('E5', 50);
  put('F5', 'PCS');
  put('G5', 4);
  put('B6', 3); // a numbered row with nothing in it is not a transfer
  // Block 2, I..M, no UNIT column, title starting over NO.
  for (const c of ['I', 'J', 'K', 'L']) put(`${c}2`, 'FROM BIRCH TO ELM GROVE');
  ['NO', 'DATE', 'ITEM', 'QUATITY', 'BAGE'].forEach((h, i) => put(`${String.fromCharCode(73 + i)}3`, h));
  put('I4', 1);
  put('K4', 'CEMENT');
  put('L4', 3);
  put('M4', 10);
  return ws;
}

describe('pilot transfers (Ruling M7-e)', () => {
  it("transfers: parses a FROM X TO Y block with header row NO/DATE/ITEM/QUATITY/UNIT/PAGE into register rows, trimming the doubled spaces in 'FROM  ALDER TO BIRCH'", () => {
    const { blocks, rows, changes } = parseTransfers(intersite(), REF);
    expect(blocks).toEqual([
      { title: 'FROM  ALDER TO BIRCH', from: 'ALDER', to: 'BIRCH', column: 2 },
      { title: 'FROM BIRCH TO ELM GROVE', from: 'BIRCH', to: 'ELMGROVE', column: 9 },
    ]);
    expect(rows).toEqual([
      { ...REF, row: 4, block: 'FROM  ALDER TO BIRCH', from: 'ALDER', to: 'BIRCH', date: '2024-11-04', dateAsWritten: '2024-11-04', dateType: 'Date cell', dateIssue: '', item: 'VINYL PLANK', quantity: '23', unit: 'BOX', page: 'P 16' },
      { ...REF, row: 5, block: 'FROM  ALDER TO BIRCH', from: 'ALDER', to: 'BIRCH', date: '2024-03-27', dateAsWritten: '27/3/24', dateType: 'text', dateIssue: '', item: 'STEEL  y10', quantity: '50', unit: 'PCS', page: '4' },
      { ...REF, row: 4, block: 'FROM BIRCH TO ELM GROVE', from: 'BIRCH', to: 'ELMGROVE', date: '', dateAsWritten: '', dateType: 'blank', dateIssue: 'BLANK', item: 'CEMENT', quantity: '3', unit: '', page: '10' },
    ]);
    // The title is read, not rewritten in silence: each tidied title is listed.
    expect(changes.map((c) => [c.row, c.column, c.old, c.new])).toEqual([
      [2, 'C', 'FROM  ALDER TO BIRCH', 'FROM ALDER TO BIRCH'],
      [2, 'I', 'FROM BIRCH TO ELM GROVE', 'FROM BIRCH TO ELMGROVE'],
    ]);
  });

  it("transfers: the proposal's best match for 'STEEL  y10' is a directory item whose normalised tokens contain 'steel' and 'd10', score in (0,1]", () => {
    const directory = [
      { code: 'CEM-01', name: 'CEMENT 50KG' },
      { code: 'ST-12', name: 'STEEL BAR D12' },
      { code: 'ST-10', name: 'Steel bar d10' },
      { code: 'ST-10B', name: 'STEEL BAR D10 12M' },
    ];
    const match = bestMatch('STEEL  y10', directory)!;
    expect(match.code).toBe('ST-10');
    const t = tokens(match.name);
    expect(t.has('STEEL') && t.has('D10')).toBe(true);
    expect(match.score).toBeGreaterThan(0);
    expect(match.score).toBeLessThanOrEqual(1);
    expect(bestMatch('FLOWERS', directory)).toBeNull();
  });
});
