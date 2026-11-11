import { HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';

/** The CHECK constraints a service translates. A union, so a typo is a compile error. */
export type CheckConstraint =
  | 'items_has_a_name'
  | 'categories_has_a_name'
  | 'movements_qty_positive'
  | 'movements_unitPrice_non_negative'
  | 'movements_unitCost_non_negative';

/**
 * Whether a database error is the named CHECK constraint firing.
 *
 * A PATCH can clear the last remaining name. Only the database knows the result (a partial update
 * cannot see the stored values), so the items_has_a_name / categories_has_a_name CHECK decides.
 * The movement CHECKs (Task 3) are the same shape, so they share this detector rather than a
 * second one with its own bugs.
 *
 * Prisma gives this no structured form: it is a PrismaClientUnknownRequestError with no code and no
 * meta, and the SQLSTATE exists only as text inside the connector error. The message starts with the
 * invocation, which can echo user-supplied text, so only what follows the engine marker (text the
 * database wrote) is inspected, and it must carry SQLSTATE 23514 and the constraint name together.
 */
export function isCheckViolation(error: unknown, constraint: CheckConstraint): boolean {
  if (!(error instanceof Prisma.PrismaClientUnknownRequestError)) return false;
  const marker = 'Error occurred during query execution:';
  const at = error.message.lastIndexOf(marker);
  if (at === -1) return false;
  const engine = error.message.slice(at + marker.length);
  return engine.includes('code: "23514"') && engine.includes(`violates check constraint \\"${constraint}\\"`);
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
