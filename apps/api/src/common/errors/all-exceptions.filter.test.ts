import { ArgumentsHost, BadRequestException, HttpException, HttpStatus, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { z } from 'zod';
import { apiErrorSchema, ERROR_CODES } from '@raseed/shared';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { DomainException } from './domain.exception';
import type { ErrorReporter } from './error-reporter';

function hostFor(url = '/x', auth?: { cid: string; sub: string }) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ requestId: 'req-1', method: 'POST', url, auth, route: { path: '/x' }, baseUrl: '' }),
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let logger: { error: jest.Mock; warn: jest.Mock };
  let reporter: { report: jest.Mock };

  beforeEach(() => {
    logger = { error: jest.fn(), warn: jest.fn() };
    reporter = { report: jest.fn() };
    filter = new AllExceptionsFilter(logger as never, reporter as ErrorReporter);
  });

  // M15 (C8, C9, D-127): one shape for every error, whatever was thrown.
  it.each([
    ['a DomainException with details', new DomainException(ERROR_CODES.SEAT_LIMIT, HttpStatus.CONFLICT, { limit: 3 })],
    ['a DomainException without details', new DomainException(ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN)],
    ['a ZodError', z.object({ qty: z.number() }).safeParse({}).error],
    ['a built-in 404', new NotFoundException()],
    ['a 413 from multer', new PayloadTooLargeException('File too large')],
    ['a 429', new HttpException('slow down', HttpStatus.TOO_MANY_REQUESTS)],
    ['an unmapped HttpException status', new HttpException('teapot', 418)],
    ['body-parser past its limit', Object.assign(new Error('too large'), { type: 'entity.too.large', status: 413, expose: true })],
    ['malformed JSON', Object.assign(new SyntaxError('bad'), { type: 'entity.parse.failed', status: 400, expose: true })],
    ['an unknown error', new Error('boom')],
  ])('every error body carries requestId and matches apiErrorSchema: %s', (_name, err) => {
    const { host, json } = hostFor();
    filter.catch(err, host);
    const body = json.mock.calls[0]![0] as unknown;
    expect(apiErrorSchema.safeParse(body)).toMatchObject({ success: true });
    expect(body).toMatchObject({ requestId: 'req-1' });
  });

  it('a request that reached the filter with no id is given one: the same in the body and the x-request-id header, never an unaccepted inbound value', () => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const setHeader = jest.fn();
    const request: { requestId?: string; header: (n: string) => string | undefined } = { header: () => 'not-a-uuid\nforged' };
    const host = {
      switchToHttp: () => ({ getResponse: () => ({ status, setHeader }), getRequest: () => request }),
    } as unknown as ArgumentsHost;
    filter.catch(new NotFoundException(), host);
    const body = json.mock.calls[0]![0] as { requestId: string };
    expect(body.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(setHeader).toHaveBeenCalledWith('x-request-id', body.requestId);
    expect(request.requestId).toBe(body.requestId);
  });

  it('renders a DomainException as its stable code', () => {
    const { host, status, json } = hostFor();
    filter.catch(new DomainException(ERROR_CODES.SEAT_LIMIT, HttpStatus.CONFLICT, { limit: 3 }), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'SEAT_LIMIT', details: { limit: 3 } });
  });

  it('omits details when there are none', () => {
    const { host, json } = hostFor();
    filter.catch(new DomainException(ERROR_CODES.FORBIDDEN, HttpStatus.FORBIDDEN), host);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'FORBIDDEN' });
  });

  it('renders a ZodError as VALIDATION_FAILED with field paths and no submitted values', () => {
    const { host, status, json } = hostFor();
    const schema = z.object({ qty: z.number(), name: z.string() });
    const result = schema.safeParse({ qty: 'hunter2-secret' });
    if (result.success) throw new Error('expected the schema to reject the input');
    filter.catch(result.error, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(json).toHaveBeenCalledWith({
      requestId: 'req-1',
      code: 'VALIDATION_FAILED',
      details: { fields: expect.arrayContaining([{ path: 'qty', code: 'invalid_type' }, { path: 'name', code: 'invalid_type' }]) },
    });
    // Neither the submitted value nor zod's message (which can quote it) may leak.
    expect(JSON.stringify(json.mock.calls)).not.toContain('hunter2-secret');
  });

  it('maps a built-in NotFoundException to NOT_FOUND', () => {
    const { host, status, json } = hostFor();
    filter.catch(new NotFoundException(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'NOT_FOUND' });
  });

  it('maps 413 (multer past its file size limit) to FILE_TOO_LARGE (D-039)', () => {
    const { host, status, json } = hostFor();
    filter.catch(new PayloadTooLargeException('File too large'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'FILE_TOO_LARGE' });
  });

  it('maps a JSON body past its route limit (body-parser) to 413 REQUEST_TOO_LARGE, not INTERNAL (D-044 final wave)', () => {
    const { host, status, json } = hostFor();
    const tooLarge = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large', status: 413, statusCode: 413, expose: true, length: 3_000_000, limit: 2_097_152,
    });
    filter.catch(tooLarge, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.PAYLOAD_TOO_LARGE);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'REQUEST_TOO_LARGE' });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('renders an aborted request body (raw-body) as 400 and does not report or log it at error level', () => {
    const { host, status, json } = hostFor();
    const aborted = Object.assign(new Error('request aborted'), { type: 'request.aborted', status: 400, statusCode: 400, expose: true });
    filter.catch(aborted, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'VALIDATION_FAILED' });
    expect(reporter.report).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('renders malformed JSON (entity.parse.failed) as 400 VALIDATION_FAILED, unreported', () => {
    const { host, status, json } = hostFor();
    const malformed = Object.assign(new SyntaxError('Unexpected end of JSON input'), {
      type: 'entity.parse.failed', status: 400, statusCode: 400, expose: true, body: '{"identifier":',
    });
    filter.catch(malformed, host);
    expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'VALIDATION_FAILED' });
    expect(JSON.stringify(json.mock.calls)).not.toContain('identifier');
    expect(reporter.report).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('still renders a non-exposed http-errors 4xx-looking object as INTERNAL', () => {
    const { host, status, json } = hostFor();
    filter.catch(Object.assign(new Error('hidden'), { type: 'request.aborted', status: 400, statusCode: 400, expose: false }), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'INTERNAL' });
    expect(reporter.report).toHaveBeenCalledTimes(1);
  });

  it('renders an unknown error as INTERNAL without leaking the message', () => {
    const { host, status, json } = hostFor();
    filter.catch(new Error('connection string postgresql://user:secret@host/db'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'INTERNAL' });
    const serialised = JSON.stringify(json.mock.calls);
    expect(serialised).not.toContain('secret');
  });

  it('logs an unknown error with the request id so it can be correlated', () => {
    const { host } = hostFor();
    const boom = new Error('boom');
    filter.catch(boom, host);
    expect(logger.error).toHaveBeenLastCalledWith({
      reqId: 'req-1', method: 'POST', path: '/x', code: 'INTERNAL', err: boom,
    });
  });

  it('logs the path only, never the query string', () => {
    const { host } = hostFor('/x?email=a@b.c&token=t');
    filter.catch(new Error('boom'), host);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('a@b.c');
    expect(logger.error.mock.calls[0]![0]).toMatchObject({ path: '/x' });
  });

  it('does not log a domain exception at error level', () => {
    const { host } = hostFor();
    filter.catch(new DomainException(ERROR_CODES.INVALID_CREDENTIALS, HttpStatus.UNAUTHORIZED), host);
    expect(logger.error).not.toHaveBeenCalled();
  });

  describe('a Prisma error', () => {
    class PrismaClientValidationError extends Error {
      override name = 'PrismaClientValidationError';
    }
    const prisma = () =>
      new PrismaClientValidationError('Invalid `prisma.customer.create()` invocation: data: { name: "Wanjiru Kamau", phone: "+254712345678" }');

    it('is logged and reported as class name only, never its message', () => {
      filter.catch(prisma(), hostFor().host);
      const logged = logger.error.mock.calls[0]![0] as { err: Error };
      const reported = reporter.report.mock.calls[0]![0] as Error;
      for (const err of [logged.err, reported]) {
        expect(err.message).toBe('PrismaClientValidationError');
        expect(`${err.message}${err.stack}`).not.toMatch(/Wanjiru|254712345678/);
      }
      expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/Wanjiru|254712345678/);
    });
  });

  describe('error reporting', () => {
    it('reports an unknown error with the request id, company, user, route and method', () => {
      const { host } = hostFor('/x?email=a@b.c', { cid: 'co-1', sub: 'us-1' });
      const boom = new Error('boom');
      filter.catch(boom, host);
      expect(reporter.report).toHaveBeenCalledTimes(1);
      expect(reporter.report).toHaveBeenCalledWith(boom, {
        requestId: 'req-1', companyId: 'co-1', userId: 'us-1', route: '/x', method: 'POST',
      });
    });

    it.each([
      ['a DomainException', new DomainException(ERROR_CODES.SEAT_LIMIT, HttpStatus.CONFLICT)],
      ['a 400', new BadRequestException()],
      ['a 401', new DomainException(ERROR_CODES.INVALID_CREDENTIALS, HttpStatus.UNAUTHORIZED)],
      ['a 429', new HttpException('slow down', HttpStatus.TOO_MANY_REQUESTS)],
      ['a 404', new NotFoundException()],
    ])('does not report %s', (_name, err) => {
      filter.catch(err, hostFor().host);
      expect(reporter.report).not.toHaveBeenCalled();
    });

    it('still answers 500 when the reporter throws', () => {
      reporter.report.mockImplementation(() => {
        throw new Error('sentry down');
      });
      const { host, status, json } = hostFor();
      expect(() => filter.catch(new Error('boom'), host)).not.toThrow();
      expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(json).toHaveBeenCalledWith({ requestId: 'req-1', code: 'INTERNAL' });
    });
  });
});
