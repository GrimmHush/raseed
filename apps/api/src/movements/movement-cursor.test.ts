import { randomUUID } from 'node:crypto';
import { DomainException } from '../common/errors/domain.exception';
import { decodeCursor, encodeCursor } from './item-card.service';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The 422 a bad cursor answers with; anything that reaches the database instead would be a 500. */
function statusOf(cursor: string): number | null {
  try {
    decodeCursor(cursor);
    return null;
  } catch (error) {
    return error instanceof DomainException ? error.getStatus() : 500;
  }
}

describe('the cursor of the item card and the movement list', () => {
  const at = '2026-12-14T08:00:00.123Z';

  it('round-trips a real position', () => {
    const row = { occurredAt: new Date(at), createdAt: new Date('2026-12-15T09:00:00.000Z'), id: randomUUID() };
    expect(decodeCursor(encodeCursor(row))).toEqual(row);
  });

  it('refuses a date the database cannot hold, in either instant', () => {
    const id = randomUUID();
    for (const far of ['+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '+010000-01-01T00:00:00.000Z', '0000-01-01T00:00:00.000Z']) {
      expect([statusOf(b64([far, at, id])), statusOf(b64([at, far, id]))]).toEqual([422, 422]);
    }
  });

  it('refuses a malformed cursor', () => {
    for (const cursor of ['not-a-cursor', b64([]), b64(['x', 'y', randomUUID()]), b64([at, at, 'nope'])]) expect(statusOf(cursor)).toBe(422);
  });
});
