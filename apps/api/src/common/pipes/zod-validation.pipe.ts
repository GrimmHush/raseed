import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { cleanText } from './clean-text';

/**
 * Validates a body, query or route param against a schema from @raseed/shared, so the API and
 * the web app enforce byte-identical rules. A ZodError propagates to
 * AllExceptionsFilter, which renders VALIDATION_FAILED.
 *
 * Body, query and param arguments are all validated, so
 * `@Query('q', new ZodValidationPipe(schema))` is a real check. Only `custom`
 * arguments (such as @CurrentUser('userId')) pass through untouched: a
 * method-level @UsePipes runs on EVERY parameter, and would otherwise try to
 * parse those as the schema (a 422). Because of that, a method-level @UsePipes
 * must only be used on routes whose body is the sole non-custom parameter;
 * otherwise attach the pipe to the individual parameter.
 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T, unknown>) {}

  transform(value: unknown, metadata?: ArgumentMetadata): T {
    if (metadata && metadata.type === 'custom') return value as T;
    return this.schema.parse(cleanText(value));
  }
}
