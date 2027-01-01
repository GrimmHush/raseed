import { cursorInstant } from './cursor-instant';

describe('cursorInstant', () => {
  it('reads an instant in years 1 to 9999', () => {
    for (const text of ['0001-01-01T00:00:00.000Z', '2026-12-14T08:00:00.123Z', '9999-12-31T23:59:59.999Z']) {
      expect(cursorInstant(text)?.toISOString()).toBe(text);
    }
  });

  it('refuses a year the database cannot hold, and text that is no date', () => {
    for (const text of ['+275760-09-13T00:00:00.000Z', '+010000-01-01T00:00:00.000Z', '0000-12-31T23:59:59.999Z', '-000001-01-01T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', 'x', '']) {
      expect(cursorInstant(text)).toBeNull();
    }
  });
});
