import ExcelJS from 'exceljs';
import { ReportId, reportsFor, Role } from '@raseed/shared';
import { reportLabels } from '../src/reports/report-labels';
import {
  assertTestDatabaseEnv,
  defaultSamplesDir,
  renderInvoiceSamples,
  renderReportSamples,
  sampleFileName,
  writeInvoiceSamples,
  writeSamples,
  type InvoiceSample,
  type ReportSample,
} from '../scripts/render-report-samples';
import { readPdfText } from './helpers/pdf-text';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

/**
 * Checklist 06 (M13 Task 10): every report, in Arabic and in English, through the services the controller
 * uses. `renderReportSamples` (scripts/render-report-samples.ts) runs here on a tiny tenant; `pnpm reports:samples` runs this spec and keeps the files in out/reports-samples.
 */
describe('report samples (checklist 06)', () => {
  let ctx: TestApp;
  let samples: ReportSample[];
  let invoices: InvoiceSample[];

  beforeAll(async () => {
    assertTestDatabaseEnv(process.env);
    ctx = await createTestApp();
    await resetDb(ctx);
    // `pnpm reports:samples` sets REPORT_SAMPLES_OUT: the files are kept for a person to open.
    const out = process.env['REPORT_SAMPLES_OUT'];
    samples = await renderReportSamples(ctx, out ? {} : { items: 12, projects: 2, movements: 60 });
    // The sample tenant is the only company; its MANAGEMENT user prints the invoice (M15 Task 16).
    const company = await ctx.owner.company.findFirstOrThrow({ select: { id: true } });
    const manager = await ctx.owner.user.findFirstOrThrow({ where: { companyId: company.id, role: Role.MANAGEMENT }, select: { id: true } });
    invoices = await renderInvoiceSamples(ctx, { companyId: company.id, userId: manager.id });
    if (out) {
      const dir = out === '1' ? defaultSamplesDir() : out;
      const written = [...(await writeSamples(samples, dir)), ...(await writeInvoiceSamples(invoices, dir))];
      for (const f of written) process.stdout.write(`${f}\n`);
    }
  }, 120_000);

  afterAll(async () => {
    await ctx.close();
  });

  const allReports = Object.values(ReportId);

  it('renders every report in both languages', () => {
    expect(reportsFor(Role.MANAGEMENT).sort()).toEqual([...allReports].sort());
    for (const id of allReports) {
      for (const locale of ['ar', 'en'] as const) {
        expect(samples.filter((s) => s.id === id && s.locale === locale)).toHaveLength(1);
      }
    }
    expect(samples).toHaveLength(allReports.length * 2);
    expect(new Set(samples.map((s) => `${s.locale}/${sampleFileName(s.id)}`)).size).toBe(samples.length);
  });

  // Final review M3: an empty report proves nothing about its layout, so checklist 06 cannot count it as evidence.
  it.each(allReports)('%s: has at least one data row in both languages', (id) => {
    for (const locale of ['ar', 'en'] as const) {
      const s = samples.find((x) => x.id === id && x.locale === locale)!;
      // Named in the failure: which report, which language.
      expect({ id, locale, empty: s.result.rows.length === 0 }).toEqual({ id, locale, empty: false });
    }
  });

  it('the invoice sample prints in both languages (C20, D-131)', () => {
    expect(invoices.map((s) => s.locale).sort()).toEqual(['ar', 'en']);
    const en = readPdfText(invoices.find((s) => s.locale === 'en')!.pdf).text;
    for (const word of ['Invoice', 'INV-', 'Paid', 'QK7SAMPLE01', 'KES ', 'not registered for VAT']) expect(en).toContain(word);
    expect(readPdfText(invoices.find((s) => s.locale === 'ar')!.pdf).rtlRuns).toContain('مدفوعة');
  });

  it('the returns sample has both kinds of return', () => {
    const s = samples.find((x) => x.id === ReportId.RETURNS && x.locale === 'en')!;
    expect(new Set(s.result.rows.map((r) => r['typeCode']))).toEqual(new Set(['RETURN_FROM_SITE', 'RETURN_TO_SUPPLIER']));
  });

  it('writes a real PDF and a real workbook for each', () => {
    for (const s of samples) {
      expect(s.pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(s.xlsx.subarray(0, 2).toString('latin1')).toBe('PK');
    }
  });

  describe('Arabic', () => {
    it.each(allReports)('%s: the PDF template is right-to-left', (id) => {
      const s = samples.find((x) => x.id === id && x.locale === 'ar')!;
      expect(s.html).toContain('<html lang="ar" dir="rtl">');
    });

    it.each(allReports)('%s: every Excel sheet is right-to-left with Arabic headers from report-labels', async (id) => {
      const s = samples.find((x) => x.id === id && x.locale === 'ar')!;
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(s.xlsx as unknown as ArrayBuffer);
      expect(wb.worksheets.length).toBeGreaterThan(0);
      const catalogue = new Set<string>(Object.values(reportLabels('ar').columns));
      for (const ws of wb.worksheets) {
        expect(ws.views[0]?.rightToLeft).toBe(true);
        const headers = (ws.getRow(1).values as unknown[]).slice(1).map(String);
        expect(headers.length).toBe(s.result.columns.length);
        for (const h of headers) {
          expect(catalogue.has(h)).toBe(true);
          expect(h).toMatch(/[؀-ۿ]/);
        }
        expect(headers).toEqual(s.result.columns.map((c: { label: string }) => c.label));
      }
    });
  });

  describe('English (control: the RTL checks above are not vacuous)', () => {
    it.each(allReports)('%s: left-to-right in both files', async (id) => {
      const s = samples.find((x) => x.id === id && x.locale === 'en')!;
      expect(s.html).toContain('<html lang="en" dir="ltr">');
      expect(s.html).not.toContain('dir="rtl"');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(s.xlsx as unknown as ArrayBuffer);
      for (const ws of wb.worksheets) expect(ws.views[0]?.rightToLeft).not.toBe(true);
    });
  });
});
