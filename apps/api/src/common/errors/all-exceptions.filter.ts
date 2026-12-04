import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  LoggerService,
} from '@nestjs/common';
import { ZodError } from 'zod';
import { ERROR_CODES, type ErrorCode } from '@raseed/shared';
import { DomainException } from './domain.exception';

interface ErrorBody {
  code: ErrorCode;
  details?: Record<string, unknown>;
}

const HTTP_STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: ERROR_CODES.VALIDATION_FAILED,
  [HttpStatus.UNAUTHORIZED]: ERROR_CODES.UNAUTHENTICATED,
  [HttpStatus.FORBIDDEN]: ERROR_CODES.FORBIDDEN,
  [HttpStatus.NOT_FOUND]: ERROR_CODES.NOT_FOUND,
  [HttpStatus.UNPROCESSABLE_ENTITY]: ERROR_CODES.VALIDATION_FAILED,
  // ThrottlerException (D-008). Without this entry a throttled login renders as
  // INTERNAL and tells the user "something went wrong", which reads as an outage
  // rather than a lockout.
  [HttpStatus.TOO_MANY_REQUESTS]: ERROR_CODES.RATE_LIMITED,
  // D-039: multer refuses an upload past its file size limit with PayloadTooLargeException.
  [HttpStatus.PAYLOAD_TOO_LARGE]: ERROR_CODES.FILE_TOO_LARGE,
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: LoggerService = new Logger(AllExceptionsFilter.name)) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<{ requestId?: string; method?: string; url?: string }>();
    const { status, body } = this.render(exception);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      // Only unexpected failures are logged at error level, and only here --
      // the response itself never carries the message, which may contain a
      // connection string or a user's data (HANDOVER section 13). The path only: a query string may
      // carry an email or token.
      this.logger.error(
        `[${request?.requestId ?? 'no-request-id'}] ${request?.method ?? ''} ${(request?.url ?? '').split('?')[0]} -> ${body.code}`,
        exception instanceof Error ? (exception.stack ?? exception.message) : String(exception),
      );
    }

    http.getResponse<{ status: (code: number) => { json: (b: ErrorBody) => void } }>()
      .status(status)
      .json(body);
  }

  private render(exception: unknown): { status: number; body: ErrorBody } {
    if (exception instanceof DomainException) {
      return {
        status: exception.getStatus(),
        body: exception.details ? { code: exception.code, details: exception.details } : { code: exception.code },
      };
    }

    if (exception instanceof ZodError) {
      return {
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        body: {
          code: ERROR_CODES.VALIDATION_FAILED,
          // Paths and zod issue codes only. An issue message can quote the
          // submitted value, which may be a password.
          details: { fields: exception.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) },
        },
      };
    }

    // body-parser refuses a JSON body past its route's limit (D-044: 2 MB for POST /sync/commands) with a
    // plain http-errors object, not an HttpException. A 413 tells the sync client to narrow its batch;
    // rendered as INTERNAL it would read as an outage and be retried unchanged forever.
    if (isBodyTooLarge(exception)) {
      return { status: HttpStatus.PAYLOAD_TOO_LARGE, body: { code: ERROR_CODES.REQUEST_TOO_LARGE } };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      return { status, body: { code: HTTP_STATUS_TO_CODE[status] ?? ERROR_CODES.INTERNAL } };
    }

    return { status: HttpStatus.INTERNAL_SERVER_ERROR, body: { code: ERROR_CODES.INTERNAL } };
  }
}

function isBodyTooLarge(exception: unknown): boolean {
  return typeof exception === 'object' && exception !== null && (exception as { type?: unknown }).type === 'entity.too.large';
}
