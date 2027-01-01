import { describe, expect, it } from 'vitest';
import {
  createIssueLinesSchema,
  createIssueSchema,
  createReceiptLinesSchema,
  createReceiptSchema,
  createReturnFromSiteSchema,
  MOVEMENT_LINES_MAX,
  itemCardQuerySchema,
  returnDetailsSchema,
} from './movement';

const uuid = '3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b';
const today = new Date().toISOString();
const base = { projectId: uuid, itemId: uuid, qty: '10', occurredAt: today };
const issueBase = { projectId: uuid, itemId: uuid, qty: '10', occurredAt: today };

describe('ids in a movement write', () => {
  it('are taken in any letter case and read in lower case, so one id is one thing', () => {
    const upper = uuid.toUpperCase();
    expect(createReceiptSchema.parse({ ...base, projectId: upper, itemId: upper })).toMatchObject({ projectId: uuid, itemId: uuid });
    expect(createIssueLinesSchema.parse({ projectId: upper, occurredAt: today, lines: [{ itemId: upper, qty: '1' }] })).toMatchObject({ projectId: uuid, lines: [{ itemId: uuid }] });
    const back = { ...base, returnReason: 'EXCESS', sourceMovementId: upper };
    expect(createReturnFromSiteSchema.parse(back).sourceMovementId).toBe(uuid);
    expect(createReceiptSchema.safeParse({ ...base, itemId: 'X' }).error?.issues.map((i) => i.code)).toEqual(['invalid_format']);
  });
});

describe('createReceiptSchema', () => {
  it('rejects a receipt with a non-positive quantity', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: '0' }).success).toBe(false);
  });
  it('rejects a quantity with more than 3 decimal places', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: '1.0001' }).success).toBe(false);
  });
  it('accepts a receipt with no unit price (price pending)', () => {
    expect(createReceiptSchema.parse({ ...base, unitPrice: undefined }).unitPrice).toBeUndefined();
  });
  it('accepts a zero unit price, which is a free delivery rather than a missing price', () => {
    expect(createReceiptSchema.parse({ ...base, unitPrice: '0' }).unitPrice).toBe('0');
  });
  it('takes unit prices to 4 places and at most 14 integer digits (Decimal(18,4))', () => {
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '12.3456' }).success).toBe(true);
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '12.34567' }).success).toBe(false);
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '9'.repeat(14) }).success).toBe(true);
    expect(createReceiptSchema.safeParse({ ...base, unitPrice: '9'.repeat(15) }).success).toBe(false);
  });
  it('rejects a quantity that is a JSON number rather than a string', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: 10 }).success).toBe(false);
  });
  it('takes a quantity under 1,000,000,000, so a scanned barcode is refused (D-236)', () => {
    expect(createReceiptSchema.safeParse({ ...base, qty: '999999999.999' }).success).toBe(true);
    expect(createReceiptSchema.safeParse({ ...base, qty: '6001234567890' }).success).toBe(false);
  });
  it('refuses a year before 2000, and not as a future date (D-236)', () => {
    const result = createReceiptSchema.safeParse({ ...base, occurredAt: '0206-12-30T12:00:00.000Z' });
    expect(result.error?.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['occurredAt', 'too_small']]);
    expect(createReceiptSchema.safeParse({ ...base, occurredAt: '2000-01-01T00:00:00.000Z' }).success).toBe(true);
  });
  it('refuses an offset no clock has', () => {
    expect(createReceiptSchema.safeParse({ ...base, occurredAt: '2026-01-01T00:00:00+99:99' }).success).toBe(false);
  });
  it('rejects exponent notation and signs that dec() would accept', () => {
    for (const qty of ['1e3', '-5', '+5', 'Infinity', '0x10', '']) {
      expect(createReceiptSchema.safeParse({ ...base, qty }).success, qty).toBe(false);
    }
  });
});

describe('several items on one receipt or issue (D-240)', () => {
  const item = (n: number) => `3f2b8c1e-5d4a-4e6f-9a7b-${String(n).padStart(12, '0')}`;
  const header = { projectId: uuid, occurredAt: today };
  const lines = (count: number) => Array.from({ length: count }, (_, i) => ({ itemId: item(i), qty: '1' }));
  const issuesOf = (r: { error?: { issues: { path: PropertyKey[]; code: string }[] } }) => r.error?.issues.map((i) => `${i.path.join('.')}:${i.code}`);

  it('takes 1 to 50 lines', () => {
    for (const schema of [createReceiptLinesSchema, createIssueLinesSchema]) {
      expect(schema.safeParse({ ...header, lines: lines(1) }).success).toBe(true);
      expect(schema.safeParse({ ...header, lines: lines(MOVEMENT_LINES_MAX) }).success).toBe(true);
      expect(issuesOf(schema.safeParse({ ...header, lines: lines(MOVEMENT_LINES_MAX + 1) }))).toEqual(['lines:too_big']);
      expect(issuesOf(schema.safeParse({ ...header, lines: [] }))).toEqual(['lines:too_small']);
    }
  });
  it('refuses an item twice, in either case of its id, and names the second line', () => {
    const [a, b] = lines(2);
    const twice = { ...header, lines: [a, b, { itemId: a!.itemId.toUpperCase(), qty: '2' }] };
    expect(issuesOf(createReceiptLinesSchema.safeParse(twice))).toEqual(['lines.2.itemId:custom']);
    expect(issuesOf(createIssueLinesSchema.safeParse(twice))).toEqual(['lines.2.itemId:custom']);
  });
  it('holds each line to the single entry rules, and points at the line', () => {
    const bad = { ...header, lines: [lines(1)[0], { itemId: 'x', qty: '0', unitPrice: '1.23456' }] };
    expect(issuesOf(createReceiptLinesSchema.safeParse(bad))?.map((i) => i.split(':')[0])).toEqual(['lines.1.itemId', 'lines.1.qty', 'lines.1.unitPrice']);
    // A type the rest of the check cannot read is refused, not a crash in the once-only rule.
    expect(createIssueLinesSchema.safeParse({ ...header, lines: [{ itemId: 7, qty: '1' }] }).success).toBe(false);
  });
  it('keeps the price and the expiry date on the line, and the paper and the place on the whole', () => {
    const receipt = createReceiptLinesSchema.parse({ ...header, supplier: ' Bamburi ', docNo: 'DN-1', unitPrice: '9', lines: [{ itemId: uuid, qty: '1', unitPrice: '0', expiryDate: '2027-02-01' }] });
    expect(receipt).toMatchObject({ supplier: 'Bamburi', docNo: 'DN-1', lines: [{ itemId: uuid, qty: '1', unitPrice: '0', expiryDate: '2027-02-01' }] });
    expect(receipt).not.toHaveProperty('unitPrice');
    const issue = createIssueLinesSchema.parse({ ...header, block: 'A', lines: [{ itemId: uuid, qty: '1', unitPrice: '5' }] });
    expect(issue).toMatchObject({ block: 'A', lines: [{ itemId: uuid, qty: '1' }] });
    expect(issue.lines[0]).not.toHaveProperty('unitPrice');
  });
});

describe('createIssueSchema', () => {
  it('accepts a valid issue (positive control for the rejections below)', () => {
    expect(createIssueSchema.safeParse(issueBase).success).toBe(true);
  });
  it('tolerates a few minutes of device clock skew but not more', () => {
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: at(2) }).success).toBe(true);
    expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: at(10) }).success).toBe(false);
  });
  it('rejects an occurredAt in the future', () => {
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    expect(createIssueSchema.safeParse({ ...issueBase, occurredAt: tomorrow }).success).toBe(false);
  });
});

describe('returnDetailsSchema', () => {
  it('requires returnNote when the reason is OTHER', () => {
    expect(returnDetailsSchema.safeParse({ returnReason: 'OTHER' }).success).toBe(false);
    expect(returnDetailsSchema.safeParse({ returnReason: 'OTHER', returnNote: '  ' }).success).toBe(
      false,
    );
    expect(returnDetailsSchema.safeParse({ returnReason: 'DAMAGED' }).success).toBe(true);
  });
});

// D-024: the card's window is a pair of company-zone days; the API turns them into instants.
describe('itemCardQuerySchema', () => {
  it('accepts YYYY-MM-DD days and keeps them as day strings', () => {
    const parsed = itemCardQuerySchema.parse({ from: '2026-11-19', to: '2026-11-19' });
    expect(parsed.from).toBe('2026-11-19');
    expect(parsed.to).toBe('2026-11-19');
  });

  it('refuses an ISO instant: the client no longer decides where a day starts', () => {
    expect(itemCardQuerySchema.safeParse({ from: '2026-11-19T00:00:00.000Z' }).success).toBe(false);
    expect(itemCardQuerySchema.safeParse({ to: '2026-11-19T23:59:59.999Z' }).success).toBe(false);
  });

  it('refuses a day that is not on the calendar', () => {
    expect(itemCardQuerySchema.safeParse({ from: '2026-02-30' }).success).toBe(false);
    expect(itemCardQuerySchema.safeParse({ from: '2026-13-01' }).success).toBe(false);
  });

  it('the receipt expiry day is the same strict calendar day', () => {
    const base = { projectId: '11111111-1111-4111-8111-111111111111', itemId: '22222222-2222-4222-8222-222222222222', qty: '1', occurredAt: '2026-11-19T10:00:00.000Z' };
    expect(createReceiptSchema.safeParse({ ...base, expiryDate: '2026-02-28' }).success).toBe(true);
    for (const bad of ['2026-02-30', '2026-04-31', '2026-13-01', '2026-2-1'])
      expect(createReceiptSchema.safeParse({ ...base, expiryDate: bad }).success).toBe(false);
  });

  it('accepts only years 1000-9998 (H-R4): the day helpers need 4 digits and headroom to add a day', () => {
    for (const bad of ['0999-12-31', '9999-01-01', '9999-12-31', '0000-01-01'])
      expect(itemCardQuerySchema.safeParse({ to: bad }).success).toBe(false);
    for (const good of ['1000-01-01', '9998-12-31'])
      expect(itemCardQuerySchema.safeParse({ to: good }).success).toBe(true);
  });

  it('accepts from equal to to and refuses from after to', () => {
    expect(itemCardQuerySchema.safeParse({ from: '2026-11-19', to: '2026-11-19' }).success).toBe(true);
    const later = itemCardQuerySchema.safeParse({ from: '2026-11-20', to: '2026-11-19' });
    expect(later.success).toBe(false);
    expect(later.error?.issues[0]?.path).toEqual(['from']);
  });
});
