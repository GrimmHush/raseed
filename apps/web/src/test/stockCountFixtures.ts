import type { StockCountLine, StockCountReview, StockCountView } from '@raseed/shared';
import { reply } from './stubApi';

/** One stock count for the web tests, in the shape the API answers (D-243). */
const AT = '2026-12-20T08:00:00.000Z';
export const COUNT = 'c0000000-0000-4000-8000-000000000001';
const SITE = { id: 'p1', name: 'Westlands' };

export const countLine = (n: number, code: string, nameEn: string, over: Partial<StockCountLine> = {}): StockCountLine => ({
  id: `l${n}`,
  item: { id: `i${n}`, code, nameEn, nameAr: null, unit: 'bag' },
  countedQty: null,
  countedAt: null,
  countedBy: null,
  version: 0,
  adjustment: null,
  ...over,
});
export const countedLine = (line: StockCountLine, countedQty: string, name = 'Amina'): StockCountLine => ({
  ...line, countedQty, countedAt: AT, countedBy: { id: name, name }, version: line.version + 1,
});

export const CEMENT = countLine(1, 'CEM-01', 'Cement');
export const SAND = countLine(2, 'SND-01', 'Sand');

export function countView(over: Partial<StockCountView> = {}): StockCountView {
  const lines = over.lines ?? [CEMENT, SAND];
  return {
    id: COUNT,
    project: SITE,
    status: 'OPEN',
    note: null,
    startedBy: { id: 'u9', name: 'Wanjiru' },
    createdAt: AT,
    closedAt: null,
    closedBy: null,
    counted: lines.filter((l) => l.countedQty !== null).length,
    total: lines.length,
    canCount: true,
    canPost: true,
    canCancel: true,
    serverTime: new Date().toISOString(),
    ...over,
    lines,
  };
}

export const countReview = (over: Partial<StockCountReview> = {}): StockCountReview => ({
  key: 'a'.repeat(64),
  uncounted: 1,
  differences: 1,
  value: '-2400',
  lines: [
    { lineId: 'l1', version: 1, item: CEMENT.item, bookQty: '100', countedQty: '97', countedAt: AT, difference: '-3', value: '-2400', enteredSince: false },
    { lineId: 'l2', version: 1, item: SAND.item, bookQty: '40', countedQty: '40', countedAt: AT, difference: '0', value: '0', enteredSince: false },
  ],
  ...over,
});

export const countSession = (role: string, timezone = 'Africa/Nairobi') =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: 'p1' },
    company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone },
  });
