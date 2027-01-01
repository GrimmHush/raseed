import { HttpException, HttpStatus } from '@nestjs/common';
import { ERROR_CODES, type ErrorCode } from '@raseed/shared';

/**
 * The only exception type services should throw. Carries a stable code that
 * the web app translates (HANDOVER section 12) -- never an English sentence
 * intended for a user.
 */
export class DomainException extends HttpException {
  constructor(
    readonly code: ErrorCode,
    status: HttpStatus,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, details }, status);
  }

  /** The same refusal, same code and status, saying more about where it happened. */
  withDetails(extra: Record<string, unknown>): DomainException {
    return new DomainException(this.code, this.getStatus(), { ...this.details, ...extra });
  }

  static notFound(entity: string): DomainException {
    return new DomainException(ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND, { entity });
  }

  static forbidden(details?: Record<string, unknown>): DomainException {
    return new DomainException(ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN, details);
  }

  static unauthenticated(code: ErrorCode = ERROR_CODES.UNAUTHENTICATED): DomainException {
    return new DomainException(code, HttpStatus.UNAUTHORIZED);
  }

  static conflict(code: ErrorCode, details?: Record<string, unknown>): DomainException {
    return new DomainException(code, HttpStatus.CONFLICT, details);
  }
}
