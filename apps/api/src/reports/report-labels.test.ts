import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Locale } from '@raseed/shared';
import { reportLabels } from './report-labels';

const webActions = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(__dirname, '../../../web/src/locales', locale, 'settings.json'), 'utf8')).audit.actions;

describe('audit action labels', () => {
  it.each([
    [Locale.EN, 'en'],
    [Locale.AR, 'ar'],
  ] as const)('the API catalogue equals the web audit.actions for %s (same keys, same text)', (locale, dir) => {
    const api = reportLabels(locale).auditActions as Record<string, string>;
    const web = webActions(dir);
    expect(Object.keys(api).sort()).toEqual(Object.keys(web).sort());
    expect(api).toEqual(web);
  });
});

describe('currency labels', () => {
  it('names every currency in both languages: the ISO code in English, the local word in Arabic', () => {
    expect(reportLabels(Locale.EN).currency).toEqual({ KES: 'KES', EGP: 'EGP', TRY: 'TRY', USD: 'USD' });
    expect(reportLabels(Locale.AR).currency).toEqual({ KES: 'شلن', EGP: 'جنيه', TRY: 'ليرة', USD: 'دولار' });
    expect(reportLabels(Locale.AR).words.currency).toBe('العملة');
    expect(reportLabels(Locale.EN).words.currency).toBe('Currency');
  });
});

describe('item card PDF labels', () => {
  const webMovements = (locale: string) =>
    JSON.parse(readFileSync(join(__dirname, '../../../web/src/locales', locale, 'movements.json'), 'utf8')) as {
      card: Record<string, string>;
      types: Record<string, string>;
    };

  it.each([
    [Locale.EN, 'en'],
    [Locale.AR, 'ar'],
  ] as const)('use the web item card words for %s (movement types, flags and columns)', (locale, dir) => {
    const api = reportLabels(locale).card;
    const web = webMovements(dir);
    expect(api.types).toEqual(web.types);
    expect(api.title).toBe(web.card.title);
    expect(api.opening).toBe(web.card.opening);
    expect(api.voided).toBe(web.card.voided);
    expect(api.notCounted).toBe(web.card.notCounted);
    expect(api.negative).toBe(web.card.negative);
    expect(api.pricePending).toBe(web.card.pricePending);
    const c = api.columns;
    expect([c.date, c.project, c.type, c.in, c.out, c.unitCost, c.value, c.runningQty, c.runningValue]).toEqual([
      web.card.date,
      web.card.project,
      web.card.type,
      web.card.in,
      web.card.out,
      web.card.unitCost,
      web.card.total,
      web.card.runningQty,
      web.card.runningValue,
    ]);
  });
});

describe('purchases by supplier labels (D-242)', () => {
  it('names the count for what it counts: receipt lines, one per item, not deliveries', () => {
    expect(reportLabels(Locale.EN).columns.receipts).toBe('Receipt lines');
    expect(reportLabels(Locale.AR).columns.receipts).toBe('عدد بنود الاستلام');
  });
});
