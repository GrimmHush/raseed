import { PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';

/**
 * Validates a body/query against a schema from @raseed/shared, so the API and
 * the web app enforce byte-identical rules. A ZodError propagates to
 * AllExceptionsFilter, which renders VALIDATION_FAILED.
 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}

  transform(value: unknown): T {
    return this.schema.parse(value);
  }
}
