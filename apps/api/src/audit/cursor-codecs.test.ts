import { randomUUID } from 'node:crypto';
import { DomainException } from '../common/errors/domain.exception';
import { decodeCursor, encodeCursor } from './audit.service';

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

describe('(at, id) cursor (audit, platform audit, companies; M15 Task 13 fix round 1)', () => {
  it('round-trips a real position', () => {
    const at = new Date('2026-12-14T08:00:00.123Z');
    const id = randomUUID();
    expect(decodeCursor(encodeCursor({ at, id }))).toEqual({ at, id });
  });

  it('refuses a date Postgres or Prisma would refuse, or one that is not its own ISO form', () => {
    const id = randomUUID();
    for (const at of ['+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '1999-12-31T23:59:59.999Z', '2026-12-14', '2026-12-14T08:00:00Z', 'Mon Dec 14 2026']) {
      refused(() => decodeCursor(b64([at, id])));
    }
  });

  it('refuses a malformed cursor', () => {
    for (const cursor of ['not-a-cursor', b64(['x', 'y']), b64([]), b64({ at: 1 })]) refused(() => decodeCursor(cursor));
  });
});
