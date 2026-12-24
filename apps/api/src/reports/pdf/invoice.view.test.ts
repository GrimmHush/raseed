import { invoiceReport, type InvoiceForPrint } from './invoice.view';

const NAIROBI = { timezone: 'Africa/Nairobi' };
const base: InvoiceForPrint = {
  number: 12,
  kind: 'SUBSCRIPTION',
  status: 'OPEN',
  amountKes: 1_234_567,
  effect: { periodStartsAt: '2027-03-01T21:30:00.000Z', periodEndsAt: '2027-04-01T21:30:00.000Z' },
  createdAt: new Date('2027-02-28T08:00:00.000Z'),
  appliedPeriod: null,
};
const value = (r: ReturnType<typeof invoiceReport>, key: string) => r.rows.find((row) => row['key'] === key)?.['value'];

describe('invoiceReport (C20, D-131)', () => {
  it('an open invoice: number, kind, the quoted period in company days, KES amount, status; KES whatever the company keeps', () => {
    const r = invoiceReport(base, NAIROBI, null, 'en', '2027-03-01T00:00:00.000Z');
    expect(value(r, 'number')).toBe('INV-000012');
    expect(value(r, 'kind')).toBe('Subscription');
    // 21:30Z is 00:30 the next day in Nairobi.
    expect(value(r, 'period')).toBe('2027-03-02 to 2027-04-02 (quoted)');
    expect(value(r, 'amount')).toBe('KES 1,234,567');
    expect(value(r, 'status')).toBe('Open');
    expect(r.rows.some((row) => row['key'] === 'reference')).toBe(false);
    expect(r).toMatchObject({ currency: 'KES', companyWide: true, provisional: false, subtitle: 'INV-000012' });
  });

  it('a paid subscription prints the period its payment applied, not the quote, and the payment', () => {
    const paid = { ...base, status: 'PAID' as const, appliedPeriod: { startsAt: '2027-03-10T09:00:00.000Z', endsAt: '2027-04-10T09:00:00.000Z' } };
    const r = invoiceReport(paid, NAIROBI, { method: 'MPESA', providerRef: 'QK7', paidAt: new Date('2027-03-10T09:00:00.000Z') }, 'en');
    expect(value(r, 'period')).toBe('2027-03-10 to 2027-04-10');
    expect([value(r, 'status'), value(r, 'method'), value(r, 'reference'), value(r, 'paidOn')]).toEqual(['Paid', 'M-Pesa', 'QK7', '2027-03-10']);
  });

  it('a paid subscription with no renewal row found falls back to the quote, labelled so', () => {
    expect(value(invoiceReport({ ...base, status: 'PAID' }, NAIROBI, null, 'en'), 'period')).toBe('2027-03-02 to 2027-04-02 (quoted)');
  });

  it('an upgrade quotes only an end; a setup fee or a malformed effect prints no period, and never throws', () => {
    const upgrade = { ...base, kind: 'UPGRADE' as const, effect: { periodEndsAt: '2027-04-01T09:00:00.000Z' } };
    expect(value(invoiceReport(upgrade, NAIROBI, null, 'en'), 'period')).toBe('until 2027-04-01 (quoted)');
    for (const effect of [{}, null, 'x', { periodEndsAt: 'not a date' }, { periodEndsAt: 7 }, []]) {
      expect(value(invoiceReport({ ...base, kind: 'SETUP_FEE', effect }, NAIROBI, null, 'en'), 'period')).toBeNull();
    }
  });

  it('O3: the VAT position is printed as a note, in both languages', () => {
    expect(invoiceReport(base, NAIROBI, null, 'en').notes).toEqual(['Issued by Raseed Stock, info@raseedstock.com', 'Prices exclude VAT. Raseed Stock is not registered for VAT.']);
    expect(invoiceReport(base, NAIROBI, null, 'ar').notes![0]!).toBe('صادرة عن رصيد ستوك، \u2066info@raseedstock.com\u2069');
    expect(invoiceReport(base, NAIROBI, null, 'ar').notes!.slice(1)).toEqual(['الأسعار لا تشمل ضريبة القيمة المضافة. رصيد ستوك غير مسجّل في ضريبة القيمة المضافة.']);
  });

  it('Arabic: the words in Arabic, each day isolated left to right inside the sentence, the amount in the billing:kes wording', () => {
    const r = invoiceReport(base, NAIROBI, null, 'ar');
    expect(r.title).toBe('فاتورة');
    expect(value(r, 'kind')).toBe('اشتراك');
    expect(value(r, 'status')).toBe('مفتوحة');
    expect(value(r, 'period')).toBe('من \u20662027-03-02\u2069 إلى \u20662027-04-02\u2069 (حسب عرض السعر)');
    // T16 minor: the web's billing:kes wording, the figure isolated left to right.
    expect(value(r, 'amount')).toBe('\u20661,234,567\u2069 شلن كيني');
  });
});
