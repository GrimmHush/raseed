import { CustomFieldEntity, type FieldDefinitionDto } from '@raseed/shared';
import { isLandscape, renderReportHtml } from '../reports/pdf/report.template';
import { movementNote, transferNote, type MovementNoteInput, type MovementNoteLine, type TransferNoteInput } from './note.view';

const ID = '1a2b3c4d-0000-4000-8000-000000000001';
const ctx = { companyName: 'Site & Sons', timezone: 'Africa/Nairobi', currency: 'KES' as const, generatedBy: 'Asha' };
const common = { id: ID, timezone: 'Africa/Nairobi', generatedAt: '2027-01-02T09:00:00.000Z' };
const cement = { code: 'CEM-1', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' };
const sand = { code: 'SND-1', nameEn: 'Sand', nameAr: null, unit: 'm3' };

const line = (over: Partial<MovementNoteLine> = {}): MovementNoteLine => ({
  item: cement, qty: '1200.5', occurredAt: '2027-01-01T21:30:00.000Z', supplier: null, docNo: null,
  block: null, floor: null, apartment: null, element: null, supervisor: null, customFields: null, ...over,
});
const receipt = (over: Partial<MovementNoteInput> = {}) =>
  movementNote({ ...common, type: 'RECEIPT', project: 'Tower <A>', lines: [line()], voided: false, changed: false, customFields: [], locale: 'en', ...over });
const transfer = (over: Partial<TransferNoteInput> = {}) =>
  transferNote({
    ...common, from: 'Tower A', to: 'Tower B', status: 'DISPATCHED', occurredAt: '2027-01-01T08:00:00.000Z', receivedAt: null, docNo: null, note: null,
    dispatchedBy: 'Musa', lines: [{ item: cement, qty: '10', receivedQty: null }], locale: 'en', ...over,
  });
const facts = (report: ReturnType<typeof receipt>) => Object.fromEntries(report.signed!.facts.map((f) => [f.label, f.value]));

describe('printed notes (D-244)', () => {
  it('a receipt: every line in its order, the company day, and the facts that are there', () => {
    const report = receipt({ lines: [line({ supplier: 'Bamburi', docNo: 'DN-7' }), line({ item: sand, qty: '3', supplier: 'Bamburi', docNo: 'DN-7' })] });
    expect(report.title).toBe('Receipt note');
    expect(report.rows.map((r) => [r.line, r.code, r.name, r.unit, r.qty])).toEqual([['1', 'CEM-1', 'Cement', 'bag', '1200.5'], ['2', 'SND-1', 'Sand', 'm3', '3']]);
    // 21:30 UTC is already the next day in Nairobi.
    expect(facts(report)).toEqual({ Reference: '1A2B3C4D', Date: '2027-01-02', Project: 'Tower <A>', Supplier: 'Bamburi', 'Delivery note': 'DN-7' });
    expect(report.signed!.signatures).toEqual(['Delivered by', 'Received by']);
  });

  it('names every different value the lines hold, where one was corrected', () => {
    expect(facts(receipt({ lines: [line({ supplier: 'Bamburi' }), line({ supplier: 'Savannah' }), line({ supplier: 'Bamburi' })] })).Supplier).toBe('\u2066\u2068Bamburi\u2069, \u2068Savannah\u2069\u2069');
    // In the note's direction, not by the first letter of the first value.
    expect(facts(receipt({ locale: 'ar', lines: [line({ supplier: 'Bamburi' }), line({ supplier: 'Savannah' })] }))['المورّد'] ?? '').toBe('\u2067\u2068Bamburi\u2069، \u2068Savannah\u2069\u2069');
  });

  it('an issue: the place, the supervisor and the company\'s own active fields', () => {
    const field = { id: 'f', entity: CustomFieldEntity.MOVEMENT, key: 'truck', labelEn: 'Truck', labelAr: 'الشاحنة', active: true } as unknown as FieldDefinitionDto;
    const report = receipt({ type: 'ISSUE', customFields: [field], lines: [line({ block: 'B', floor: '2', supervisor: 'Otieno', customFields: { truck: 'KBX 1', gone: 'x' } })] });
    expect(facts(report)).toMatchObject({ Location: '\u2066\u2068B\u2069 / \u20682\u2069\u2069', Supervisor: 'Otieno', Truck: 'KBX 1' });
    expect(JSON.stringify(report)).not.toContain('gone');
    expect(report.signed!.signatures).toEqual(['Issued by', 'Received by']);
  });

  it('each part of a place keeps its own direction, so an Arabic floor stays between a Latin block and the apartment', () => {
    const at = { block: 'A', floor: 'الأول', apartment: '333', element: 'Slab' };
    const place = '\u2066\u2068A\u2069 / \u2068الأول\u2069 / \u2068333\u2069 / \u2068Slab\u2069\u2069';
    expect(facts(receipt({ type: 'ISSUE', lines: [line(at)] })).Location).toBe(place);
    // Two places side by side are also kept apart from each other.
    expect(facts(receipt({ type: 'ISSUE', lines: [line(at), line({ block: 'B' })] })).Location).toBe(`\u2066\u2068${place}\u2069, \u2068\u2066\u2068B\u2069\u2069\u2069\u2069`);
  });

  it('the parts of a place run in the direction of the note, not of the first letter in them', () => {
    const place = (at: Partial<MovementNoteLine>) => Object.values(facts(receipt({ type: 'ISSUE', locale: 'ar', lines: [line(at)] }))).find((v) => v.includes(' / '));
    expect(place({ block: '2', floor: '3', apartment: '7' })).toBe('\u2067\u20682\u2069 / \u20683\u2069 / \u20687\u2069\u2069');
    expect(place({ block: 'A', floor: '3' })).toBe('\u2067\u2068A\u2069 / \u20683\u2069\u2069');
    expect(facts(receipt({ type: 'ISSUE', lines: [line({ block: 'أ', floor: '3' })] })).Location).toBe('\u2066\u2068أ\u2069 / \u20683\u2069\u2069');
    expect(facts(receipt({ type: 'ISSUE' }))).not.toHaveProperty('Location');
  });

  it('a field whose key is a word every object answers to prints only what was typed in it', () => {
    const field = { id: 'f', entity: CustomFieldEntity.MOVEMENT, key: 'constructor', labelEn: 'Constructor', labelAr: 'المنفّذ', active: true } as unknown as FieldDefinitionDto;
    expect(facts(receipt({ customFields: [field], lines: [line({ customFields: {} }), line({ customFields: null })] }))).not.toHaveProperty('Constructor');
    expect(facts(receipt({ customFields: [field], lines: [line({ customFields: JSON.parse('{"constructor":"Otieno"}') })] })).Constructor).toBe('Otieno');
  });

  it('says so when the entry was voided, or changed after it was first recorded', () => {
    expect(receipt({ voided: true, changed: true }).notes).toEqual(['Voided: this entry no longer counts.']);
    expect(receipt({ changed: true }).notes).toEqual(['Corrected after it was first recorded: an earlier copy may differ.']);
    expect(receipt({ changed: true, locale: 'ar' }).notes).toEqual(['صُحّح هذا القيد بعد تسجيله أول مرة، وقد تختلف عنه نسخة مطبوعة قبل ذلك.']);
    expect(receipt().notes).toEqual([]);
  });

  it('names itself at the foot of every page, in the document\'s own font', () => {
    expect(receipt().signed!.footer).toBe('Receipt note · Reference: \u20661A2B3C4D\u2069');
    const html = renderReportHtml(transfer({ locale: 'ar' }), ctx);
    expect(html).toContain('@page { @bottom-right { content: "إذن تحويل · المرجع: \u20661A2B3C4D\u2069"; font-family: \'IBM Plex Sans Arabic\'');
    expect(renderReportHtml(receipt(), ctx)).toContain('@page { @bottom-left {');
  });

  it('keeps the last two lines, what was added and the signatures together', () => {
    const html = renderReportHtml(receipt({ changed: true, lines: [line(), line({ item: sand }), line({ item: { ...cement, code: 'CEM-9' } })] }), ctx);
    expect(html).toMatch(/tbody\.end \{ break-inside: avoid; \}/);
    const [start, end] = html.slice(html.indexOf('<table>')).split('<tbody class="end">') as [string, string];
    expect(start).toContain('CEM-1');
    expect(start).not.toContain('SND-1');
    for (const part of ['SND-1', 'CEM-9', 'Corrected after', 'Delivered by']) expect(end.split('</tbody>')[0]).toContain(part);
    // One line alone has nothing before it, and nothing is printed twice.
    expect(renderReportHtml(receipt(), ctx).match(/CEM-1</g)).toHaveLength(1);
  });

  it('a long label wraps, so its value has room beside it', () => {
    const html = renderReportHtml(receipt(), ctx);
    expect(html).toMatch(/\.facts dt \{[^}]*max-inline-size: 60%; overflow-wrap: anywhere; \}/);
    expect(html).not.toMatch(/\.facts dt \{[^}]*nowrap/);
  });

  it('several words just under the longest a cell takes whole may break too, so the quantities stay on the paper', () => {
    const broken = (code: string, name: string, unit: string) =>
      [...renderReportHtml(receipt({ lines: [line({ item: { code, nameEn: name, nameAr: null, unit } })] }), ctx).matchAll(/<span class="long">(.*?)<\/span>/g)].map((m) => m[1]);
    expect(broken('W'.repeat(25), `Cable ${'W'.repeat(28)}`, 'M'.repeat(20))).toEqual(['W'.repeat(25), 'W'.repeat(28), 'M'.repeat(20)]);
    // One such word beside ordinary ones fits, and is left whole.
    expect(broken('CABLE_XLPE_4X240MM2', 'Cable of a long ordinary name with polyethylene', 'metre')).toEqual([]);
  });

  it('words joined by no-break spaces count as the one word the browser takes them for', () => {
    const broken = (name: string) =>
      [...renderReportHtml(receipt({ locale: 'ar', lines: [line({ item: { code: 'GS-1', nameEn: name, nameAr: null, unit: 'pcs' } })] }), ctx).matchAll(/<span class="long">(.*?)<\/span>/g)].map((m) => m[1]);
    const name = 'Galvanised steel hollow section rectangular';
    for (const space of ['\u00a0', '\u202f', '\u2007', '\ufeff']) expect(broken(name.replaceAll(' ', space))).toEqual([name.replaceAll(' ', space)]);
    expect(broken(name)).toEqual([]);
  });

  it('a transfer on its way leaves the received column to be filled in by hand', () => {
    const report = transfer({ note: 'Gate 2' });
    expect(report.rows[0]).toMatchObject({ qty: '10', receivedQty: null });
    expect(report.columns.map((c) => c.label)).toContain('Received');
    expect(report.signed!.signatures).toEqual(['Sent by', 'Driver', 'Received by']);
    expect(report.notes).toEqual(['\u2068Gate 2\u2069']);
  });

  it('a received transfer shows what arrived; a cancelled one has no such column and says so', () => {
    expect(transfer({ status: 'PARTIALLY_RECEIVED', receivedAt: '2027-01-02T08:00:00.000Z', lines: [{ item: cement, qty: '10', receivedQty: '8' }] }).rows[0]!.receivedQty).toBe('8');
    const cancelled = transfer({ status: 'CANCELLED' });
    expect(cancelled.columns.map((c) => c.label)).not.toContain('Received');
    expect(cancelled.notes).toEqual(['Cancelled: this transfer no longer counts.']);
  });

  it('carries no price, value or currency, in either language, and stays upright', () => {
    for (const locale of ['en', 'ar'] as const) {
      for (const report of [receipt({ locale }), transfer({ locale })]) {
        expect(report.columns.some((c) => c.kind === 'money')).toBe(false);
        expect(isLandscape(report)).toBe(false);
        expect(renderReportHtml(report, ctx)).not.toMatch(/KES|شلن|Currency|العملة/);
      }
    }
  });

  it('prints in Arabic with Western digits, the Arabic name where there is one, and everything escaped', () => {
    const html = renderReportHtml(receipt({ locale: 'ar', lines: [line(), line({ item: sand })] }), ctx);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('إذن استلام');
    expect(html).toContain('أسمنت');
    expect(html).toContain('Sand');
    expect(html).toContain('1,200.5');
    expect(html).toContain('<bdi dir="ltr">2027-01-02</bdi>');
    expect(html).toContain('Tower &lt;A&gt;');
    expect(html).not.toContain('Tower <A>');
    expect(html.match(/class="line"/g)).toHaveLength(6);
  });
});
