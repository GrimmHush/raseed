import { describe, expect, it } from 'vitest';
import { legalStatus, legalStatusSchema } from './legal';
import { DAY_MS } from './subscription';
import { TERMS_BANNER_DAYS_AFTER } from './terms';

const publishedAt = new Date('2027-01-01T09:00:00.000Z');
const effectiveAt = new Date('2027-01-31T09:00:00.000Z');
const version = { version: '2027-01-01', publishedAt, effectiveAt };

describe('legalStatus (M17c T3, C6, C7)', () => {
  it('dormant: every terms field null and nothing dismissed; a scheduled cancel is still answered (T7)', () => {
    expect(legalStatus(null, false, null)).toEqual({ current: null, effectiveAt: null, bannerFrom: null, bannerUntil: null, dismissed: false, cancelsAt: null });
    const cancelsAt = new Date('2027-02-01T00:00:00.000Z');
    expect(legalStatus(null, false, cancelsAt).cancelsAt).toBe('2027-02-01T00:00:00.000Z');
  });

  it('a published version: its label, effectiveAt, the banner window to effectiveAt + 14 days, and the dismissal', () => {
    const status = legalStatus(version, true, null);
    expect(status).toEqual({
      current: '2027-01-01',
      effectiveAt: '2027-01-31T09:00:00.000Z',
      bannerFrom: '2027-01-01T09:00:00.000Z',
      bannerUntil: new Date(effectiveAt.getTime() + TERMS_BANNER_DAYS_AFTER * DAY_MS).toISOString(),
      dismissed: true,
      cancelsAt: null,
    });
    expect(status.bannerUntil).toBe('2027-02-14T09:00:00.000Z');
    expect(legalStatusSchema.parse(status)).toEqual(status);
  });

  it('the schema is strict: the removed M17 fields are refused', () => {
    const status = legalStatus(version, false, null);
    expect(legalStatusSchema.safeParse({ ...status, mustAccept: false }).success).toBe(false);
    expect(legalStatusSchema.safeParse({ ...status, accepted: true }).success).toBe(false);
  });
});
