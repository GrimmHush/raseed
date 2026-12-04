import { migrate } from './index';
import { proposeElements, readTransferMapping } from './mappings';
import { AS_OF, directory, log, LOG_REF, pilotSheets, sheet } from './test-books';

describe('pilot element mapping (Ruling M7-d)', () => {
  it("elements: proposal maps 'Slab' and 'slab ' to 'slab', 'columns' to 'column' when 'column' occurs; applying a confirmed file rewrites the element and lists each change", async () => {
    const proposal = proposeElements(['Slab', 'slab ', 'slab', 'columns', 'column', 'columns', 'sides']);
    expect(proposal).toEqual([
      { element: 'Slab', count: 1, proposed: 'slab' },
      { element: 'column', count: 1, proposed: 'column' },
      { element: 'columns', count: 2, proposed: 'column' },
      { element: 'sides', count: 1, proposed: 'sides' },
      { element: 'slab', count: 1, proposed: 'slab' },
      { element: 'slab ', count: 1, proposed: 'slab' },
    ]);

    const mapping = sheet('elements', ['element', 'count', 'proposed', 'confirmed'], [
      ['Slab', 1, 'slab', 'slab'],
      ['slab ', 1, 'slab', 'slab'],
      ['columns', 1, 'column', 'column'],
      ['column', 1, 'column', 'column'],
    ]);
    const result = await migrate(
      pilotSheets({
        directory: directory([['A-1', 'Steel', 'Bar', 'PCS', null, null, null, null, null]]),
        log: log([
          { code: 'A-1', date: '1/8/26', element: 'Slab', qtyOut: 1 },
          { code: 'A-1', date: '2/8/26', element: 'slab ', qtyOut: 1 },
          { code: 'A-1', date: '3/8/26', element: 'columns', qtyOut: 1 },
          { code: 'A-1', date: '4/8/26', element: 'column', qtyOut: 1 },
        ]),
        elementMapping: mapping,
      }),
      AS_OF,
    );
    expect(result.logs[0]!.kept.map((r) => r['element'])).toEqual(['slab', 'slab', 'column', 'column']);
    expect(result.changes.map((c) => [c.file, c.sheet, c.row, c.column, c.field, c.old, c.new])).toEqual([
      [LOG_REF.file, LOG_REF.sheet, 2, 'I', 'element', 'Slab', 'slab'],
      [LOG_REF.file, LOG_REF.sheet, 3, 'I', 'element', 'slab ', 'slab'],
      [LOG_REF.file, LOG_REF.sheet, 4, 'I', 'element', 'columns', 'column'],
    ]);
    expect(result.elements.find((e) => e.element === 'Slab')).toEqual({ element: 'Slab', count: 1, proposed: 'slab', confirmed: 'slab' });
  });

  it('elements: without a confirmed file the elements import unchanged', async () => {
    const result = await migrate(
      pilotSheets({ directory: directory([['A-1', 'Steel', 'Bar', 'PCS', null, null, null, null, null]]), log: log([{ code: 'A-1', date: '1/8/26', element: 'Slab', qtyOut: 1 }]) }),
      AS_OF,
    );
    expect(result.logs[0]!.kept[0]!['element']).toBe('Slab');
    expect(result.changes).toEqual([]);
  });
});

describe('pilot confirmed mapping files (Review Focus 2)', () => {
  it('mappings: a confirmed file with a blank row, a lower-case code, an unknown code and a duplicate source text applies the good rows, upper-cases the code, and lists the unknown and the duplicate as refused with reasons', () => {
    const ws = sheet('transfers', [' Free  Text', 'count', 'best match code', 'best match name', 'score', 'Confirmed Code '], [
      ['STEEL  y10', 2, 'ST-10', 'STEEL D10', 1, 'st-10'],
      [],
      ['CEMENT', 1, 'CEM-1', 'CEMENT', 1, 'XX-99'],
      ['STEEL  y10', 2, 'ST-10', 'STEEL D10', 1, 'CEM-1'],
      ['SAND', 1, '', '', 0, ' cem-1 '],
      ['FLOWERS', 1, '', '', 0, null],
    ]);
    const { map, refused } = readTransferMapping(ws, { codes: new Set(['ST-10', 'CEM-1']), texts: new Set(['STEEL  y10', 'CEMENT', 'SAND', 'FLOWERS']) });
    expect(Object.fromEntries(map)).toEqual({ 'STEEL  y10': 'ST-10', SAND: 'CEM-1' });
    expect(refused).toEqual([
      { file: 'transfer-mapping.xlsx', row: 4, value: 'XX-99', reason: 'Code XX-99 is not in the directory' },
      { file: 'transfer-mapping.xlsx', row: 5, value: 'STEEL  y10', reason: 'Free text repeated: row 2 stands' },
    ]);
  });

  it('mappings: a confirmed file without its columns is refused whole, never a crash', () => {
    const ws = sheet('x', ['text', 'code'], [['CEMENT', 'CEM-1']]);
    const { map, refused } = readTransferMapping(ws, { codes: new Set(['CEM-1']), texts: new Set(['CEMENT']) });
    expect(map.size).toBe(0);
    expect(refused).toEqual([expect.objectContaining({ row: 1, value: 'free text, confirmed code' })]);
  });
});
