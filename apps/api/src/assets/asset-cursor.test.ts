import { randomUUID } from 'node:crypto';
import { DomainException } from '../common/errors/domain.exception';
import { decodeAssetCursor, encodeAssetCursor } from './assets.service';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A refusal is the 422 VALIDATION_FAILED on `cursor`, never a value the database would then refuse with a 500. */
function refused(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainException);
    expect((error as DomainException).getStatus()).toBe(422);
    return;
  }
  throw new Error('the cursor was accepted');
}

describe('asset (name, id) cursor (M15 Task 13 fix round 1)', () => {
  it('round-trips a 120-character Arabic name, within the query schema\'s 2048', () => {
    const row = { name: 'ب'.repeat(120), id: randomUUID() };
    const cursor = encodeAssetCursor(row);
    expect(cursor.length).toBeLessThanOrEqual(2048);
    expect(decodeAssetCursor(cursor)).toEqual(row);
  });

  it('refuses what no asset could have: a long name, a NUL, a lone surrogate, a bad id', () => {
    const id = randomUUID();
    for (const value of [['x'.repeat(121), id], ['a\u0000b', id], ['\ud800', id], ['Drill', 'not-a-uuid'], [1, id], []]) {
      refused(() => decodeAssetCursor(b64(value)));
    }
  });
});
