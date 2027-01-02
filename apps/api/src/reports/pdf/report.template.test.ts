import { formatMoney, formatQty } from '@raseed/shared';
import type { ReportResult } from '../report.types';
import { isLandscape, renderReportHtml, type PrintableReport } from './report.template';

const EASTERN_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/;

function fixture(overrides: Partial<ReportResult> & Pick<PrintableReport, 'companyWide'> = {}): ReportResult & PrintableReport {
  return {
    id: 'STOCK_VALUATION',
    title: 'تقييم المخزون',
    filters: { from: null, to: null, projectId: 'p1', projectName: 'موقع <أ>' },
    generatedAt: '2026-11-19T22:30:00.000Z',
    locale: 'ar',
    columns: [
      { key: 'code', label: 'الكود', kind: 'text' },
      { key: 'name', label: 'الصنف', kind: 'text' },
      { key: 'qty', label: 'الكمية', kind: 'qty' },
      { key: 'value', label: 'القيمة', kind: 'money' },
    ],
    rows: [
      { code: 'TIL-01', name: 'بلاط <script>alert(1)</script> & "x"', qty: '1234.5', value: '12345.678', nameEn: 'Floor tile', nameAr: 'بلاط' },
      { code: null, name: 'المجموع الفرعي', qty: null, value: '12345.68', rowKind: 'SUBTOTAL' },
    ],
    totals: { value: '1234567.891' },
    provisional: true,
    notes: ['ملاحظة <b>مهمة</b>'],
    ...overrides,
  };
}

const ctx = { companyName: 'شركة & أبناؤه', timezone: 'Africa/Nairobi', currency: 'EGP' as const, generatedBy: 'سارة <م>' };

describe('PDF report template (D-033)', () => {
  it('Arabic: dir="rtl", lang="ar", the embedded font as a data URL, and no remote URL', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).toMatch(/<html[^>]*\sdir="rtl"/);
    expect(html).toMatch(/<html[^>]*\slang="ar"/);
    expect(html).toContain("font-family: 'IBM Plex Sans Arabic'");
    expect(html).toMatch(/src: url\(data:font\/woff2;base64,[A-Za-z0-9+/]{1000,}/);
    expect(html).not.toMatch(/(src|href)=["']?https?:/i);
    expect(html).not.toMatch(/url\(["']?https?:/i);
  });

  it('English: dir="ltr", lang="en"', () => {
    const html = renderReportHtml(fixture({ locale: 'en', title: 'Stock valuation' }), ctx);
    expect(html).toMatch(/<html[^>]*\sdir="ltr"/);
    expect(html).toMatch(/<html[^>]*\slang="en"/);
  });

  it('escapes every value: names, notes, the company and the filters', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;');
    expect(html).toContain('ملاحظة &lt;b&gt;مهمة&lt;/b&gt;');
    expect(html).toContain('شركة &amp; أبناؤه');
    expect(html).toContain('موقع &lt;أ&gt;');
  });

  it('isolates names with <bdi>', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).toContain('<bdi>بلاط &lt;script&gt;');
    expect(html).toContain('<bdi>شركة &amp; أبناؤه</bdi>');
    expect(html).toContain('<bdi>موقع &lt;أ&gt;</bdi>');
  });

  it('Western digits with thousands separators, in Arabic too: the shared formatters', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).not.toMatch(EASTERN_DIGITS);
    expect(html).toContain(formatQty('1234.5', 'ar'));
    expect(html).toContain('1,234.5');
    expect(html).toContain(formatMoney('12345.678', 'ar'));
    expect(html).toContain('12,345.68');
    // The totals row is the server's total, formatted, never summed here.
    expect(html).toContain('1,234,567.89');
  });

  it('header: company, title, filters in words, generation time in the company zone', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).toContain('تقييم المخزون');
    expect(html).toContain('المشروع');
    // 22:30Z on the 19th is 01:30 on the 20th in Nairobi.
    expect(html).toContain('2026-11-20 01:30');
    const all = renderReportHtml(fixture({ filters: { from: '2026-11-01', to: '2026-11-19', projectId: null, projectName: null } }), ctx);
    expect(all).toContain('كل المشاريع');
    expect(all).toContain('2026-11-01');
    expect(all).toContain('2026-11-19');
  });

  // Ruling M3b-R7: a company-wide report (the audit log) names no project, not even "all projects".
  it('header: a company-wide report prints no project part', () => {
    const html = renderReportHtml(
      fixture({ companyWide: true, filters: { from: '2026-11-01', to: '2026-11-19', projectId: null, projectName: null } }),
      ctx,
    );
    expect(html).not.toContain('المشروع');
    expect(html).not.toContain('كل المشاريع');
    expect(html).toContain('2026-11-01');
  });

  it('SUBTOTAL rows are bold, the totals row is labelled, provisional and notes are printed', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).toMatch(/<tr class="subtotal">/);
    expect(html).toMatch(/<tr class="total">[\s\S]*الإجمالي/);
    expect(html).toContain('مؤقت');
    expect(html).toContain('ملاحظة');
  });

  it('names the company currency next to the generated stamp, in the report language', () => {
    expect(renderReportHtml(fixture(), ctx)).toMatch(/أنشئ بواسطة[\s\S]*العملة: جنيه/);
    expect(renderReportHtml(fixture({ locale: 'en' }), { ...ctx, currency: 'TRY' })).toContain('Currency: TRY');
    expect(renderReportHtml(fixture(), { ...ctx, currency: 'KES' })).toContain('العملة: شلن');
  });

  it('number columns align to the end edge (logical alignment)', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).toMatch(/\.num\s*\{[^}]*text-align:\s*end/);
    expect(html).not.toMatch(/text-align:\s*(left|right)/);
  });

  it('sections: one table per section, each with its label', () => {
    const html = renderReportHtml(
      fixture({
        sections: [
          { key: 'FAST', label: 'سريعة' },
          { key: 'SLOW', label: 'بطيئة' },
        ],
        rows: [
          { code: 'A', name: 'أ', qty: '1', value: '1', section: 'FAST' },
          { code: 'B', name: 'ب', qty: '2', value: '2', section: 'SLOW' },
        ],
      }),
      ctx,
    );
    expect(html.match(/<table/g)).toHaveLength(2);
    expect(html.indexOf('سريعة')).toBeLessThan(html.indexOf('بطيئة'));
  });

  // O7 (D-130): who printed it and when, in the report language; the name is escaped and isolated.
  it('header: Generated by <name>, <date> in English and Arabic, the name escaped, the date printed once', () => {
    const en = renderReportHtml(fixture({ locale: 'en' }), { ...ctx, generatedBy: 'Sara <Admin> & Co' });
    expect(en).toContain('Generated by <bdi>Sara &lt;Admin&gt; &amp; Co</bdi>, <bdi dir="ltr">2026-11-20 01:30</bdi>');
    expect(en).not.toContain('<Admin>');
    expect(en.match(/2026-11-20 01:30/g)).toHaveLength(1);
    const ar = renderReportHtml(fixture(), ctx);
    expect(ar).toContain('أنشئ بواسطة <bdi>سارة &lt;م&gt;</bdi>، <bdi dir="ltr">2026-11-20 01:30</bdi>');
    expect(ar.match(/2026-11-20 01:30/g)).toHaveLength(1);
  });

  it('header: a user named "{date}" or "{name}" is printed as written, the stamp once (T15 minor)', () => {
    const en = renderReportHtml(fixture({ locale: 'en' }), { ...ctx, generatedBy: '{date} {name}' });
    expect(en).toContain('Generated by <bdi>{date} {name}</bdi>, <bdi dir="ltr">2026-11-20 01:30</bdi>');
    expect(en.match(/2026-11-20 01:30/g)).toHaveLength(1);
    const ar = renderReportHtml(fixture(), { ...ctx, generatedBy: '{date}' });
    expect(ar).toContain('أنشئ بواسطة <bdi>{date}</bdi>، <bdi dir="ltr">2026-11-20 01:30</bdi>');
  });

  it('header: a mixed-script name in an English report keeps both scripts inside one isolate (T15 minor)', () => {
    const en = renderReportHtml(fixture({ locale: 'en' }), { ...ctx, generatedBy: 'Sara سارة 2' });
    expect(en).toContain('Generated by <bdi>Sara سارة 2</bdi>, <bdi dir="ltr">2026-11-20 01:30</bdi>');
  });

  // A word with no place to break would push the columns after it off the paper (M38 finding 14).
  it('a very long word may break anywhere; ordinary words, hyphenated codes and numbers are left alone', () => {
    const code = `CABLE_XLPE_4X240MM2_${'W'.repeat(20)}`;
    const digits = '1234-5678-9012-3456-7890-1234-5678';
    const html = renderReportHtml(
      fixture({
        rows: [
          { code, name: `Cable <${'x'.repeat(30)}> black`, qty: '1234567890123456789012345678901.5', value: null },
          { code: 'ARMOURED-CABLE-FOUR-CORE-STEEL-WIRE', name: 'A name of many ordinary words that is long as a whole', qty: '1', value: '1' },
          { code: digits, name: 'y'.repeat(29), qty: '1', value: '1' },
        ],
      }),
      ctx,
    );
    const long = [...html.matchAll(/<span class="long">(.*?)<\/span>/g)].map((m) => m[1]);
    expect(long).toEqual([code, `&lt;${'x'.repeat(30)}&gt;`, digits]);
    expect(html).toContain('<bdi>Cable <span class="long">');
    expect(html).toMatch(/\.long \{ overflow-wrap: anywhere; \}/);
    expect(html).toMatch(/\.num \{[^}]*white-space: nowrap/);
  });

  it('an ordinary report names nothing in the corner of its pages, and keeps its notes after the table', () => {
    const html = renderReportHtml(fixture(), ctx);
    expect(html).not.toContain('@page');
    expect(html).not.toContain('<tbody class="end">');
    expect(html.indexOf('ملاحظة')).toBeGreaterThan(html.indexOf('</table>'));
  });

  it('landscape when more than 6 columns', () => {
    expect(isLandscape(fixture())).toBe(false);
    const cols = Array.from({ length: 7 }, (_, i) => ({ key: `c${i}`, label: `c${i}`, kind: 'text' as const }));
    expect(isLandscape(fixture({ columns: cols }))).toBe(true);
  });
});
