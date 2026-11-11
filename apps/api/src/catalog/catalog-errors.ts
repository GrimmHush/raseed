import { HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';

/**
 * A PATCH can clear the last remaining name. Only the database knows the result (a partial update
 * cannot see the stored values), so the items_has_a_name / categories_has_a_name CHECK decides, and
 * its violation surfaces here as a raw Prisma error, not a P2002. Matched by constraint name so an
 * unrelated CHECK is never mistaken for it.
 */
export function isNameCheckViolation(error: unknown, constraint: 'items_has_a_name' | 'categories_has_a_name'): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) &&
    !(error instanceof Prisma.PrismaClientUnknownRequestError)
  ) {
    return false;
  }
  return error.message.includes(constraint);
}

/** The same shape AllExceptionsFilter renders for a ZodError, so the client handles one 422. */
export function nameRequired(): DomainException {
  return new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path: 'nameEn', code: 'custom' }],
  });
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export function isForeignKeyViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003';
}
