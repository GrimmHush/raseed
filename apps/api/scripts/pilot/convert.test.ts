import ExcelJS from 'exceljs';
import { migrate } from './index';
import { reportWorkbook } from './report';
import { AS_OF, directory, log, LOG_REF, pilotSheets, sheet } from './test-books';

const ITEM = ['A-1', 'Tiles', 'Floor tile', 'BOX', null, null, null, null, null];

/** A report sheet's rows below the header, as arrays of cell values (column A first). */
async function reportSheet(buffer: Buffer, name: string): Promise<unknown[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.getWorksheet(name)!;
  const out: unknown[][] = [];
  ws.eachRow((row, n) => {
    if (n > 1) out.push((row.values as unknown[]).slice(1));
  });
  return out;
}

describe('pilot convert (Ruling M7-b)', () => {
  it("convert: a '-' in pieces per box becomes blank and is listed in Changes", async () => {
    const result = await migrate(pilotSheets({ directory: directory([['A-1', 'Tiles', 'Floor tile', 'BOX', null, '-', null, null, null]]), log: log([]) }), AS_OF);
    expect(result.items.kept).toHaveLength(1);
    expect(result.items.kept[0]!['pcsPerBox']).toBeNull();
    expect(result.changes).toEqual([
      expect.objectContaining({ file: '_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx', sheet: 'Master_Items_Directory', row: 2, column: 'F', field: 'pcsPerBox', old: '-', new: '' }),
    ]);
  });

  it('convert: an empty description takes the code as name and TBC as unit, both listed', async () => {
    const result = await migrate(pilotSheets({ directory: directory([['B-7', 'Doors', null, null, null, null, null, null, null]]), log: log([]) }), AS_OF);
    expect(result.items.kept[0]).toMatchObject({ code: 'B-7', nameEn: 'B-7', unit: 'TBC' });
    expect(result.changes.map((c) => [c.row, c.column, c.field, c.old, c.new])).toEqual([
      [2, 'C', 'nameEn', '', 'B-7'],
      [2, 'D', 'unit', '', 'TBC'],
    ]);
  });

  it('convert: a row the pipeline would refuse (quantity 0) is excluded with INVALID_VALUE and is not in the template', async () => {
    const result = await migrate(
      pilotSheets({ directory: directory([ITEM]), log: log([{ code: 'A-1', date: '1/8/26', qtyIn: 0 }, { code: 'A-1', date: '2/8/26', qtyOut: 3 }]) }),
      AS_OF,
    );
    const [ostrea] = result.logs;
    expect(ostrea!.kept.map((r) => r.sourceRow)).toEqual([3]);
    const refused = ostrea!.judged.find((j) => j.row.sourceRow === 2)!;
    expect(refused.errors.map((e) => [e.code, e.column])).toEqual([['INVALID_VALUE', 'qty']]);

    const excluded = await reportSheet(await reportWorkbook(result, AS_OF), 'Excluded rows');
    expect(excluded).toEqual([[LOG_REF.file, LOG_REF.sheet, 2, 'OSTREA', 'RECEIPT', 'A-1', 'qty', 'INVALID_VALUE', '0']]);
  });
});

describe('pilot dates (Ruling M7-c)', () => {
  /** 8 October 2026 as Excel stored it; typed `10/8/26` it may have meant 10 August. */
  const OCT_8 = new Date(Date.UTC(2026, 9, 8));

  it('dates: a Date cell on day ≤ 12 differing from its month is listed in Dates to confirm with both readings, and imported as stored', async () => {
    const result = await migrate(pilotSheets({ directory: directory([ITEM]), log: log([{ code: 'A-1', date: OCT_8, qtyOut: 2 }]) }), AS_OF);
    expect(result.logs[0]!.kept[0]!['date']).toEqual(OCT_8);
    expect(result.changes).toEqual([]);

    const toConfirm = await reportSheet(await reportWorkbook(result, AS_OF), 'Dates to confirm');
    expect(toConfirm).toEqual([[LOG_REF.file, LOG_REF.sheet, 2, 'OSTREA', 'A-1', '2026-10-08', '2026-08-10', 1, 'no']]);
  });

  it('dates: date-corrections.xlsx applies a confirmed date and lists the change', async () => {
    const corrections = sheet('corrections', ['File', 'Sheet', 'Row', 'Confirmed date'], [[LOG_REF.file, LOG_REF.sheet, 2, '10/8/2026']]);
    const result = await migrate(
      pilotSheets({ directory: directory([ITEM]), log: log([{ code: 'A-1', date: OCT_8, qtyOut: 2 }]), dateCorrections: corrections }),
      AS_OF,
    );
    expect(result.logs[0]!.kept[0]!['date']).toBe('2026-08-10');
    expect(result.changes).toEqual([
      expect.objectContaining({ file: LOG_REF.file, sheet: LOG_REF.sheet, row: 2, column: 'D', field: 'date', old: '2026-10-08', new: '2026-08-10' }),
    ]);
    expect(result.refused).toEqual([]);
    // Confirmed, so no longer a date to confirm.
    expect(await reportSheet(await reportWorkbook(result, AS_OF), 'Dates to confirm')).toEqual([]);
  });

  it('dates: a row the client confirms as stored changes nothing but is no longer a date to confirm', async () => {
    const corrections = sheet('corrections', ['File', 'Sheet', 'Row', 'Confirmed date'], [[LOG_REF.file, LOG_REF.sheet, 2, '8/10/2026']]);
    const result = await migrate(
      pilotSheets({ directory: directory([ITEM]), log: log([{ code: 'A-1', date: OCT_8, qtyOut: 2 }]), dateCorrections: corrections }),
      AS_OF,
    );
    expect(result.logs[0]!.kept[0]!['date']).toEqual(OCT_8);
    expect(result.changes).toEqual([]);
    expect(result.refused).toEqual([]);
    const report = await reportWorkbook(result, AS_OF);
    expect(await reportSheet(report, 'Dates to confirm')).toEqual([]);
    const summary = await reportSheet(report, 'Summary');
    expect(summary.find((r) => r[0] === 'Dates to confirm (source rows)')!.slice(2, 3)).toEqual([0]);
  });
});
