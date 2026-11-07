import type { ArgumentMetadata } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe';

const pipe = new ZodValidationPipe(z.object({ locale: z.enum(['ar', 'en']) }));
const meta = (type: ArgumentMetadata['type']): ArgumentMetadata => ({ type });

describe('ZodValidationPipe', () => {
  it('parses and returns a valid body', () => {
    expect(pipe.transform({ locale: 'ar' }, meta('body'))).toEqual({ locale: 'ar' });
  });

  it('throws on an invalid body', () => {
    expect(() => pipe.transform({ locale: 'fr' }, meta('body'))).toThrow();
  });

  it.each(['custom', 'param', 'query'] as const)('passes a %s argument through untouched', (type) => {
    // Would throw if parsed against the body schema.
    expect(pipe.transform('a-user-id', meta(type))).toBe('a-user-id');
  });

  it('still validates when called with no metadata', () => {
    expect(() => pipe.transform('x')).toThrow();
  });
});
