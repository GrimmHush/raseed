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
import { type ErrorReporter, getErrorReporter } from './error-reporter';
import { toSafeError } from './safe-error';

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
  constructor(
    private readonly logger: LoggerService = new Logger(AllExceptionsFilter.name),
    private readonly reporter: ErrorReporter = getErrorReporter(),
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<{
      requestId?: string;
      method?: string;
      url?: string;
      baseUrl?: string;
      route?: { path?: string };
      auth?: { cid?: string; sub?: string };
    }>();
    const { status, body } = this.render(exception);

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      // Only unexpected failures are logged at error level, and only here --
      // the response itself never carries the message, which may contain a
      // connection string or a user's data (HANDOVER section 13). The path only: a query string may
      // carry an email or token.
      this.logger.error({
        reqId: request?.requestId,
        method: request?.method,
        path: (request?.url ?? '').split('?')[0],
        code: body.code,
        // A Prisma error's message carries argument values (names, phones): class, code and fields only.
        err: toSafeError(exception),
      });
      this.report(toSafeError(exception), request);
    }

    http.getResponse<{ status: (code: number) => { json: (b: ErrorBody) => void } }>()
      .status(status)
      .json(body);
  }

  /** Only the ids an error report may carry. A failing reporter must never turn a 500 into a hang or a crash. */
  private report(
    exception: unknown,
    request: { requestId?: string; method?: string; baseUrl?: string; route?: { path?: string }; auth?: { cid?: string; sub?: string } } | undefined,
  ): void {
    try {
      this.reporter.report(exception, {
        requestId: request?.requestId,
        companyId: request?.auth?.cid,
        userId: request?.auth?.sub,
        route: request?.route?.path === undefined ? undefined : `${request.baseUrl ?? ''}${request.route.path}`,
        method: request?.method,
      });
    } catch (e) {
      this.logger.warn?.({ reqId: request?.requestId, msg: 'error reporter failed', err: e instanceof Error ? e.message : 'unknown' });
    }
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

    // Any other exposed http-errors 4xx from the parser stack: a client that aborts mid-body (raw-body,
    // `request.aborted`, Sentry RASEED-API-3) or sends a body that is not valid JSON. The client's fault, so
    // neither logged at error level nor reported; the body never carries the error message.
    if (isClientHttpError(exception)) {
      const status = exception.status;
      return { status, body: { code: HTTP_STATUS_TO_CODE[status] ?? ERROR_CODES.VALIDATION_FAILED } };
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

/** An http-errors-shaped object (body-parser, raw-body): `expose` true and an integer 4xx `status`. */
export function isClientHttpError(exception: unknown): exception is { status: number; type?: string } {
  if (typeof exception !== 'object' || exception === null) return false;
  const e = exception as { expose?: unknown; status?: unknown };
  return e.expose === true && typeof e.status === 'number' && Number.isInteger(e.status) && e.status >= 400 && e.status <= 499;
}
