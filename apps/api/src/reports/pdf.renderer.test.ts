import { asciiPart, exportFileName } from './pdf.renderer';

const ID = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';

describe('exportFileName (C27, D-130)', () => {
  it('names the project by an ASCII slug of its name', () => {
    expect(exportFileName('stock-on-hand', 'OSTREA', ID, '2026-12-07', 'xlsx')).toBe('stock-on-hand_OSTREA_2026-12-07.xlsx');
    expect(exportFileName('stock-on-hand', 'Site A / Phase "2"', ID, '2026-12-07', 'pdf')).toBe('stock-on-hand_Site-A-Phase-2_2026-12-07.pdf');
  });

  it('an Arabic project name gives the id prefix in the filename', () => {
    expect(exportFileName('transfers', 'موقع الرياض', ID, '2026-12-07', 'pdf')).toBe('transfers_3f2b8c1e_2026-12-07.pdf');
  });

  it('keeps the ASCII part of a mixed name; no project gives base and day only', () => {
    expect(exportFileName('returns', 'برج B2', ID, '2026-12-07', 'xlsx')).toBe('returns_B2_2026-12-07.xlsx');
    expect(exportFileName('audit-log', null, null, '2026-12-07', 'xlsx')).toBe('audit-log_2026-12-07.xlsx');
  });

  it('never lets a quote, a slash or a non-ASCII character into the header value', () => {
    const name = exportFileName('item-card-CEM-01', '"; filename="x.exe', ID, '2026-12-07', 'pdf');
    expect(name).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(asciiPart('ä"/\\', 'fallback')).toBe('fallback');
  });
});
