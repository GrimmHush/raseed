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
    customFields: [field('truck', 'Truck plate', 'رقم الشاحنة'), field('gate', null, 'البوابة')],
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
      'Supplier: Bamburi, Delivery note: DN-42, Truck plate: KDA 123X',
      'Location: A / 2 / Slab, Supervisor: Omar',
      null,
    ]);
  });

  it("uses the reader's language, and the other label when a field has one only", () => {
    expect(report([row({ customFields: { truck: '7', gate: '3' } })], 'ar').rows[0]!.details).toBe('رقم الشاحنة: \u20687\u2069، البوابة: \u20683\u2069');
    expect(report([row({ customFields: { gate: '3' } })]).rows[0]!.details).toBe('البوابة: 3');
  });

  it('keeps the opening quantity with its unit, and the value, each in its place in an Arabic line', () => {
    expect(report([row()], 'ar').notes).toEqual(['الرصيد الافتتاحي: \u20680 bag\u2069 · \u20660.00\u2069']);
  });
});
