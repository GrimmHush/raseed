import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';

/**
 * Validates a body/query against a schema from @raseed/shared, so the API and
 * the web app enforce byte-identical rules. A ZodError propagates to
 * AllExceptionsFilter, which renders VALIDATION_FAILED.
 *
 * Only the request body is validated. A method-level @UsePipes runs on EVERY
 * parameter, including custom ones such as @CurrentUser('userId'), and would
 * otherwise try to parse them as the body schema (a 422). Anything that is not
 * the body passes through untouched, which makes @UsePipes safe to use anywhere.
 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}

  transform(value: unknown, metadata?: ArgumentMetadata): T {
    if (metadata && metadata.type !== 'body') return value as T;
    return this.schema.parse(value);
  }
}
