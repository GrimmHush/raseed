import { UpdateCompanyPipe } from '../../company/company.controller';
import { cleanText } from './clean-text';

describe('cleanText (D-236)', () => {
  it('drops a NUL and half an emoji, and keeps whole emoji, Arabic and line breaks', () => {
    expect(cleanText('a\u0000b')).toBe('ab');
    expect(cleanText('Ahmed \ud83d')).toBe('Ahmed ');
    expect(cleanText('\ude00x')).toBe('x');
    expect(cleanText('\ud83d\ude00 أسمنت\n2')).toBe('\ud83d\ude00 أسمنت\n2');
  });

  it('reaches every string of a body, an offline batch included, and no other value', () => {
    const body = { commands: [{ id: 'x', payload: { supplier: 'A\u0000', qty: '1', lines: [1, null, 'b\ud800'] } }], on: true };
    expect(cleanText(body)).toEqual({ commands: [{ id: 'x', payload: { supplier: 'A', qty: '1', lines: [1, null, 'b'] } }], on: true });
  });

  it('leaves a password as it was sent', () => {
    expect(cleanText({ password: 'a\u0000', newPassword: 'b\u0000' })).toEqual({ password: 'a\u0000', newPassword: 'b\u0000' });
  });

  it('takes a body nested deeper than the stack', () => {
    const deep = JSON.parse('['.repeat(50_000) + ']'.repeat(50_000)) as unknown;
    expect(() => cleanText(deep)).not.toThrow();
  });

  it('covers the company settings, whose pipe parses for itself', () => {
    expect(new UpdateCompanyPipe().transform({ name: 'Co\u0000 \ud800X' })).toMatchObject({ name: 'Co X' });
  });
});
