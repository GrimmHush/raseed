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

  it('validates a query argument', () => {
    const q = new ZodValidationPipe(z.string().min(3));
    expect(q.transform('abc', meta('query'))).toBe('abc');
    expect(() => q.transform('a', meta('query'))).toThrow();
  });

  it('validates a param argument', () => {
    const uuid = new ZodValidationPipe(z.string().uuid());
    expect(() => uuid.transform('not-a-uuid', meta('param'))).toThrow();
    const id = '123e4567-e89b-42d3-a456-426614174000';
    expect(uuid.transform(id, meta('param'))).toBe(id);
  });

  it('passes a custom argument through untouched', () => {
    // Would throw if parsed against the body schema.
    expect(pipe.transform('a-user-id', meta('custom'))).toBe('a-user-id');
  });

  it('still validates when called with no metadata', () => {
    expect(() => pipe.transform('x')).toThrow();
  });
});
