import ExcelJS from 'exceljs';
import {
  bilingualHeader,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_COMPRESSION_RATIO,
  IMPORT_MAX_INFLATED_BYTES,
  IMPORT_MAX_ZIP_ENTRIES,
  IMPORT_RATIO_FLOOR_BYTES,
  IMPORT_TEMPLATES,
  ImportKind,
  ImportTooLargeReason,
} from '@raseed/shared';
import { readZip, writeZip, zeroBomb, zeroFragment, DEFLATE_END, type ZipEntryIn } from '../../../test/helpers/zip';
import { loadWorkbook, mapSheet } from './read-workbook';
import { writeTemplate } from './write-template';
import { checkZipLimits } from './zip-limits';

/**
 * M14-j (D-112): an upload's zip is inflated and counted on its real bytes before exceljs loads it,
 * and no sheet may be wider than IMPORT_MAX_COLUMNS. Hostile files are hand-built with
 * `test/helpers/zip.ts`, never with exceljs's writer; each is a valid small workbook plus the hostile
 * part, so with the counter removed it would load (the refusal is the cap's, not a parse failure).
 */

const ITEMS = IMPORT_TEMPLATES.ITEMS;
const SLOW_MS = 60_000;

async function itemsBook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(ITEMS.columns.map((c) => bilingualHeader(c)));
  ws.addRow([EXAMPLE_MARKER, ...ITEMS.columns.slice(1).map((c) => c.example)]);
  ws.addRow(['CEM-001', 'Cement', 'إسمنت', 'Cement', 'bag', 20]);
  ws.addRow(['TIL-002', 'Tile', 'بلاط', 'Tiles', 'box', 5]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Rejects with the DomainException's code and details. */
async function refusal(p: Promise<unknown>): Promise<{ code: string; status: number; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    const err = e as { code: string; getStatus: () => number; details?: Record<string, unknown> };
    return { code: err.code, status: err.getStatus(), details: err.details };
  }
  throw new Error('expected a refusal');
}

const tooLarge = (details: Record<string, unknown>) => ({ code: ERROR_CODES.IMPORT_TOO_LARGE, status: 422, details });
const INFLATED = { reason: ImportTooLargeReason.INFLATED_SIZE, maxBytes: IMPORT_MAX_INFLATED_BYTES };
const RATIO = { reason: ImportTooLargeReason.COMPRESSION_RATIO, maxRatio: IMPORT_MAX_COMPRESSION_RATIO };

/** `n` media entries of `size` zeros each, compressed far below the ratio floor's notice. */
function zeroEntries(n: number, size: number, extra: Partial<ZipEntryIn> = {}): ZipEntryIn[] {
  const raw = zeroBomb(size, 1);
  return Array.from({ length: n }, (_, i) => ({ name: `xl/media/pad${i}.bin`, raw, ...extra }));
}

/** Appends `copies` more copies of the zip's last central record (all pointing at its local header) and fixes the end record. */
function duplicateLastCentral(zip: Buffer, copies: number): Buffer {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const cdOffset = zip.readUInt32LE(eocd + 16);
  const cdSize = zip.readUInt32LE(eocd + 12);
  const lastStart = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), eocd);
  const last = zip.subarray(lastStart, cdOffset + cdSize);
  const end = Buffer.from(zip.subarray(eocd));
  const count = zip.readUInt16LE(eocd + 10) + copies;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cdSize + copies * last.length, 12);
  return Buffer.concat([zip.subarray(0, cdOffset + cdSize), ...Array.from({ length: copies }, () => last), end]);
}

let base: { name: string; data: Buffer }[];
let baseline: Awaited<ReturnType<typeof loadWorkbook>>;
let baseBuffer: Buffer;
const loadSpy = () => jest.spyOn(Object.getPrototypeOf(new ExcelJS.Workbook().xlsx) as { load: () => Promise<unknown> }, 'load');

beforeAll(async () => {
  baseBuffer = await itemsBook();
  base = readZip(baseBuffer);
  baseline = await loadWorkbook(baseBuffer);
});
afterEach(() => jest.restoreAllMocks());

describe('loadWorkbook zip limits (M14-j, D-112)', () => {
  it('positive control: the hostile fixtures\' base workbook loads, with its rows', () => {
    expect(baseline.rows.map((r) => r.cells[0])).toEqual([
      { t: 's', v: EXAMPLE_MARKER },
      { t: 's', v: 'CEM-001' },
      { t: 's', v: 'TIL-002' },
    ]);
  });

  it(
    `refuses more than ${IMPORT_MAX_INFLATED_BYTES} bytes inflated in all, across entries each under the ratio floor, before exceljs loads it`,
    async () => {
      const spy = loadSpy();
      // 53 entries of 1,000,000 zeros: each under the 1 MiB ratio floor, together past 50 MiB (52,428,800).
      const bomb = writeZip([...base, ...zeroEntries(53, 1_000_000)]);
      expect(bomb.length).toBeLessThan(200_000);
      expect(await refusal(loadWorkbook(bomb))).toEqual(tooLarge(INFLATED));
      expect(spy).not.toHaveBeenCalled();
    },
    SLOW_MS,
  );

  it(
    'counts the real inflated bytes when every header lies that each entry is 10 bytes',
    async () => {
      const spy = loadSpy();
      const liar = writeZip([...base, ...zeroEntries(53, 1_000_000, { declaredSize: 10 })]);
      expect(await refusal(loadWorkbook(liar))).toEqual(tooLarge(INFLATED));
      expect(spy).not.toHaveBeenCalled();
    },
    SLOW_MS,
  );

  it('refuses one entry past 1 MB inflated at more than 100:1, whatever its header says, before exceljs loads it', async () => {
    const spy = loadSpy();
    const ratio = writeZip([...base, { name: 'xl/media/big.bin', raw: zeroBomb(1024 * 1024, 3) }]);
    expect(await refusal(loadWorkbook(ratio))).toEqual(tooLarge(RATIO));
    const lying = writeZip([...base, { name: 'xl/media/big.bin', raw: zeroBomb(1024 * 1024, 3), declaredSize: 1000 }]);
    expect(await refusal(loadWorkbook(lying))).toEqual(tooLarge(RATIO));
    expect(spy).not.toHaveBeenCalled();
  });

  it('a single 1 GB entry (about 1 MB compressed, so under 100:1 until 100 MB) stops at the 50 MB total, inside the entry', async () => {
    const spy = loadSpy();
    const gig = writeZip([...base, { name: 'xl/media/gig.bin', raw: zeroBomb(1024 * 1024, 1024), declaredSize: 100 }]);
    expect(await refusal(loadWorkbook(gig))).toEqual(tooLarge(INFLATED));
    expect(spy).not.toHaveBeenCalled();
  });

  it('the ratio rule starts past 1 MB: an entry of exactly 1 MB at ~1000:1 passes the walk, 1 MB + 16 KiB does not', async () => {
    const at = writeZip([...base, { name: 'xl/media/edge.bin', raw: zeroBomb(IMPORT_RATIO_FLOOR_BYTES, 1) }]);
    expect(await checkZipLimits(at)).toMatchObject({ ok: true });
    const past = writeZip([...base, { name: 'xl/media/edge.bin', raw: zeroBomb(IMPORT_RATIO_FLOOR_BYTES + 16 * 1024, 1) }]);
    expect(await checkZipLimits(past)).toEqual({ ok: false, kind: 'tooLarge', details: RATIO });
  });

  it(
    'counts stored (method 0) entries by their real bytes: 4 MB stored that claims 1 byte, plus 49 MB deflated, is past the cap; with 47 MB it is not',
    async () => {
      const stored: ZipEntryIn = { name: 'xl/media/stored.bin', method: 0, data: Buffer.alloc(4_000_000, 7), declaredSize: 1 };
      expect(await checkZipLimits(writeZip([...base, stored, ...zeroEntries(49, 1_000_000)]))).toEqual({
        ok: false,
        kind: 'tooLarge',
        details: INFLATED,
      });
      // Control: the same walk under the cap passes, so the refusal above is the stored bytes'.
      const under = await checkZipLimits(writeZip([...base, stored, ...zeroEntries(47, 1_000_000)]));
      expect(under).toMatchObject({ ok: true });
      expect((under as { inflatedBytes: number }).inflatedBytes).toBeGreaterThan(51_000_000);
      // And without the stored entry, 49 MB deflated alone is under the cap: the 4 MB stored bytes are what tipped it.
      expect(await checkZipLimits(writeZip([...base, ...zeroEntries(49, 1_000_000)]))).toMatchObject({ ok: true });
    },
    SLOW_MS,
  );

  it(`refuses more than ${IMPORT_MAX_ZIP_ENTRIES} entries before inflating any; exactly ${IMPORT_MAX_ZIP_ENTRIES} pass the walk`, async () => {
    const tiny = (n: number): ZipEntryIn[] => Array.from({ length: n }, (_, i) => ({ name: `x/${i}`, method: 0, data: Buffer.from('a') }));
    const many = writeZip([...base, ...tiny(IMPORT_MAX_ZIP_ENTRIES + 1 - base.length)]);
    expect(await refusal(loadWorkbook(many))).toEqual(tooLarge({ reason: ImportTooLargeReason.ZIP_ENTRIES, max: IMPORT_MAX_ZIP_ENTRIES }));
    expect(await checkZipLimits(writeZip([...base, ...tiny(IMPORT_MAX_ZIP_ENTRIES - base.length)]))).toMatchObject({
      ok: true,
      entries: IMPORT_MAX_ZIP_ENTRIES,
    });
  });

  it('refuses central entries that share one local header (overlapping ranges) with IMPORT_FILE_INVALID, before exceljs loads it', async () => {
    const spy = loadSpy();
    // A valid workbook plus an entry of empty stored deflate blocks (inflates to nothing), then 50 more
    // central records pointing at that same local header: every cap passes, so only the overlap check stops it.
    const empty = Buffer.concat([...Array.from({ length: 1000 }, () => Buffer.from([0x00, 0x00, 0x00, 0xff, 0xff])), DEFLATE_END]);
    const zip = writeZip([...base, { name: 'xl/media/e.bin', raw: { compressed: empty, size: 0 } }]);
    const shared = duplicateLastCentral(zip, 50);
    expect(await refusal(loadWorkbook(shared))).toEqual({ code: ERROR_CODES.IMPORT_FILE_INVALID, status: 422, details: undefined });
    expect(spy).not.toHaveBeenCalled();
    // Two entries are enough.
    expect(await checkZipLimits(duplicateLastCentral(zip, 1))).toEqual({ ok: false, kind: 'invalid' });
    // Control: the same file without the copies passes the walk.
    expect(await checkZipLimits(zip)).toMatchObject({ ok: true });
  });

  it.each([
    ['an encrypted entry', (): Buffer => {
      const z = writeZip(base);
      // Set bit 0 in the first central header's flags.
      const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      z.writeUInt16LE(z.readUInt16LE(cd + 8) | 1, cd + 8);
      return z;
    }],
    ['a method other than stored or deflate', (): Buffer => {
      const z = writeZip(base);
      const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      z.writeUInt16LE(12, cd + 10);
      return z;
    }],
    ['bytes before the zip', (): Buffer => Buffer.concat([Buffer.from('PK junk'), writeZip(base)])],
    ['a deflate stream cut short', (): Buffer => writeZip([...base, { name: 'xl/media/cut.bin', raw: { compressed: zeroFragment(4096), size: 4096 } }])],
    ['an entry whose data runs past the end', (): Buffer => {
      const z = writeZip(base);
      const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
      z.writeUInt32LE(z.length * 2, cd + 20);
      return z;
    }],
  ])('refuses %s with IMPORT_FILE_INVALID, as a shape the walk does not mirror', async (_name, make) => {
    expect(await refusal(loadWorkbook(make()))).toEqual({ code: ERROR_CODES.IMPORT_FILE_INVALID, status: 422, details: undefined });
  });
});

describe('loadWorkbook accepts workbooks in other writers\' zip shapes (fail-closed is not acceptable here)', () => {
  const unixTime = Buffer.from([0x55, 0x54, 0x05, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]); // a local-only 0x5455 field
  it.each<[string, () => Buffer]>([
    ['every entry stored (method 0)', () => writeZip(base.map((e) => ({ ...e, method: 0 })))],
    ['data descriptors with their signature (Excel, Java writers)', () => writeZip(base.map((e) => ({ ...e, dataDescriptor: 'signed' })))],
    ['data descriptors without a signature', () => writeZip(base.map((e) => ({ ...e, dataDescriptor: 'unsigned' })))],
    [
      'mixed: folder entries, stored and deflated, local-only extra fields (LibreOffice, Google Sheets shapes)',
      () =>
        writeZip([
          { name: 'xl/', method: 0, data: Buffer.alloc(0) },
          { name: 'xl/worksheets/', method: 8, data: Buffer.alloc(0) },
          ...base.map((e, i): ZipEntryIn => ({ ...e, method: i % 2 ? 0 : 8, localExtra: unixTime, dataDescriptor: i % 3 ? undefined : 'signed' })),
        ]),
    ],
    ['zip64 end records and zip64 extra fields on small entries', () => writeZip(base, { zip64: true })],
  ])('%s', async (_name, make) => {
    const buf = make();
    expect(await checkZipLimits(buf)).toMatchObject({ ok: true });
    expect(await loadWorkbook(buf)).toEqual(baseline);
  });

  it.each(Object.values(ImportKind))('the real %s import template, in both languages, passes the walk and loads', async (kind) => {
    for (const locale of ['en', 'ar'] as const) {
      const buf = await writeTemplate(kind, { locale, customDefs: [] });
      expect(await checkZipLimits(buf)).toMatchObject({ ok: true });
      const sheet = await loadWorkbook(buf);
      expect(() => mapSheet(sheet, IMPORT_TEMPLATES[kind], [])).not.toThrow();
    }
  });

  it('a deflate stream built of several blocks inflates and counts every block', async () => {
    const blocks = Buffer.concat([zeroFragment(1000), zeroFragment(2000), DEFLATE_END]);
    const r = await checkZipLimits(writeZip([...base, { name: 'xl/media/b.bin', raw: { compressed: blocks, size: 3000 } }]));
    const plain = await checkZipLimits(writeZip(base));
    expect((r as { inflatedBytes: number }).inflatedBytes - (plain as { inflatedBytes: number }).inflatedBytes).toBe(3000);
  });
});

describe(`loadWorkbook column cap: at most ${IMPORT_MAX_COLUMNS} in any sheet (M14-j)`, () => {
  async function wide(cols: number, opts: { sheet?: 'first' | 'second'; styledOnly?: boolean } = {}): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('data');
    ws.addRow(ITEMS.columns.map((c) => bilingualHeader(c)));
    ws.addRow(['CEM-001', 'Cement', 'إسمنت', 'Cement', 'bag', 20]);
    const target = opts.sheet === 'second' ? wb.addWorksheet('notes') : ws;
    // exceljs's columnCount skips rows with no value, so the formatted cell sits in a row that has one.
    if (opts.styledOnly) target.getCell(2, cols).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    else target.getCell(3, cols).value = 'x';
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  const COLUMNS = (columns: number) => tooLarge({ reason: ImportTooLargeReason.COLUMNS, columns, max: IMPORT_MAX_COLUMNS });

  it(`refuses a ${IMPORT_MAX_COLUMNS + 1}-column sheet; ${IMPORT_MAX_COLUMNS} columns load`, async () => {
    expect(await refusal(loadWorkbook(await wide(IMPORT_MAX_COLUMNS + 1)))).toEqual(COLUMNS(IMPORT_MAX_COLUMNS + 1));
    const ok = await loadWorkbook(await wide(IMPORT_MAX_COLUMNS));
    expect(ok.header).toHaveLength(IMPORT_MAX_COLUMNS);
  });

  it('refuses a too-wide second sheet too ("any sheet"), and the 16,384-column extreme', async () => {
    expect(await refusal(loadWorkbook(await wide(IMPORT_MAX_COLUMNS + 1, { sheet: 'second' })))).toEqual(COLUMNS(IMPORT_MAX_COLUMNS + 1));
    expect(await refusal(loadWorkbook(await wide(16_384)))).toEqual(COLUMNS(16_384));
  });

  it('counts exceljs\'s columnCount, so a formatted empty cell past the cap, in a row with values, counts (documented in D-112)', async () => {
    expect(await refusal(loadWorkbook(await wide(IMPORT_MAX_COLUMNS + 1, { styledOnly: true })))).toEqual(COLUMNS(IMPORT_MAX_COLUMNS + 1));
  });
});
