import type { FieldDefinitionDto, LocaleValue } from '@raseed/shared';
import { itemCardReport, type CardForPrint } from './item-card.view';

const ZERO = { qty: '0', avgCost: '0', value: '0' };
const row = (over: Partial<CardForPrint['rows'][number]> = {}): CardForPrint['rows'][number] => ({
  type: 'RECEIPT', direction: 'IN', projectId: 'p', qty: '1', unitCost: '1', totalValue: '1', occurredAt: '2027-01-01T09:00:00.000Z',
  voided: false, inBalance: true, negative: false, pricePending: false, voidReason: null, reason: null, returnReason: null, returnNote: null,
  supplier: null, docNo: null, block: null, floor: null, apartment: null, element: null, supervisor: null, customFields: null,
  runningBalance: ZERO, ...over,
});
const field = (key: string, labelEn: string | null, labelAr: string | null): FieldDefinitionDto => ({
  id: key, entity: 'MOVEMENT', key, labelEn, labelAr, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0,
});
const report = (rows: CardForPrint['rows'], locale: LocaleValue = 'en') =>
  itemCardReport({
    card: { rows, openingBalance: ZERO, balance: { ...ZERO, provisional: false } },
    item: { code: 'C', nameEn: 'Cement', nameAr: null, unit: 'bag' },
    filters: { from: null, to: null, projectId: 'p', projectName: 'Site' },
    projectNames: new Map(),
    customFields: [field('truck', 'Truck plate', 'رقم الشاحنة'), field('gate', null, 'البوابة'), field('constructor', 'Constructor', null)],
    locale, timezone: 'Africa/Nairobi', generatedAt: '2027-01-01T10:00:00.000Z',
  });

describe('itemCardReport details (D-237)', () => {
  it('has no Details column when no row has any', () => {
    expect(report([row(), row({ customFields: { old: 'value of a removed field' } })]).columns.map((c) => c.key)).not.toContain('details');
  });

  it('lists supplier, delivery note, place, supervisor and the custom fields, and leaves out what is blank', () => {
    const printed = report([
      row({ supplier: 'Bamburi', docNo: 'DN-42', customFields: { truck: 'KDA 123X', gate: null, old: 'x' } }),
      row({ type: 'ISSUE', direction: 'OUT', block: 'A', floor: '2', element: 'Slab', supervisor: 'Omar' }),
      row(),
    ]);
    expect(printed.columns.map((c) => c.key)).toContain('details');
    expect(printed.rows.map((r) => r.details)).toEqual([
      'Supplier: \u2068Bamburi\u2069, Delivery note: \u2068DN-42\u2069, \u2068Truck plate: \u2068KDA 123X\u2069\u2069',
      'Location: \u2068A\u2069 / \u20682\u2069 / \u2068Slab\u2069, Supervisor: \u2068Omar\u2069',
      null,
    ]);
  });

  it("uses the reader's language, and the other label when a field has one only", () => {
    expect(report([row({ customFields: { truck: '7', gate: '3' } })], 'ar').rows[0]!.details).toBe('\u2068رقم الشاحنة: \u20687\u2069\u2069، \u2068البوابة: \u20683\u2069\u2069');
    expect(report([row({ customFields: { gate: '3' } })]).rows[0]!.details).toBe('\u2068البوابة: \u20683\u2069\u2069');
  });

  it.each(['en', 'ar'] as const)('keeps an Arabic block before the floor number after it (%s)', (locale) => {
    const details = report([row({ type: 'ISSUE', direction: 'OUT', block: 'عمارة ب', floor: '2', apartment: '12', element: 'Slab 3' })], locale).rows[0]!.details;
    expect(details).toContain(': \u2068عمارة ب\u2069 / \u20682\u2069 / \u206812\u2069 / \u2068Slab 3\u2069');
  });

  // Unisolated, an Arabic reader gets "Ali :Truck plate: KDA 123X، Driver": the last value beside the first label.
  it('keeps each value beside its own label when the fields are labelled in the other language only', () => {
    const gateAndConstructor = report([row({ customFields: { gate: '3', constructor: 'Ali' } })], 'ar').rows[0]!.details!;
    expect(gateAndConstructor.split('، ')).toEqual(['\u2068البوابة: \u20683\u2069\u2069', '\u2068Constructor: \u2068Ali\u2069\u2069']);
  });

  it('prints nothing for a field whose key is "constructor" until an entry holds a value for it', () => {
    expect(report([row({ customFields: { truck: '7' } })]).rows[0]!.details).toBe('\u2068Truck plate: \u20687\u2069\u2069');
    expect(report([row({ customFields: { constructor: 'Ali' } })]).rows[0]!.details).toBe('\u2068Constructor: \u2068Ali\u2069\u2069');
  });

  it('keeps the opening quantity with its unit, and the value, each in its place in an Arabic line', () => {
    expect(report([row()], 'ar').notes).toEqual(['الرصيد الافتتاحي: \u20680 bag\u2069 · \u20660.00\u2069']);
  });
});
