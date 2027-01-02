import { describe, expect, it } from 'vitest';
import { noteReference } from './note-reference';

describe('noteReference (D-244)', () => {
  it('is the first eight characters of the id, in capitals', () => {
    expect(noteReference('1a2b3c4d-0000-4000-8000-000000000001')).toBe('1A2B3C4D');
  });
});
