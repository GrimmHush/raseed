import { HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ERROR_CODES } from '@raseed/shared';
import { z, ZodError } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { NO_TRANSFER_NAMED, namedResult, PayloadRejected, rejectionOf, rolesOf } from './sync.service';

describe('rolesOf', () => {
  class Routes {
    @Roles('STOREKEEPER')
    guarded() {}
    open() {}
  }

  it("reads the route's own @Roles", () => {
    expect(rolesOf(new Reflector(), Routes.prototype.guarded)).toEqual(['STOREKEEPER']);
  });

  it('fails closed: a handler with no @Roles metadata refuses to build a command handler', () => {
    expect(() => rolesOf(new Reflector(), Routes.prototype.open)).toThrow(/declares no @Roles/);
  });
});

describe('rejectionOf', () => {
  it("maps the payload parse's PayloadRejected to VALIDATION_FAILED with paths and codes", () => {
    const parsed = z.object({ qty: z.string() }).safeParse({ qty: 1 });
    if (parsed.success) throw new Error('expected a failed parse');
    expect(rejectionOf('c1', new PayloadRejected(parsed.error))).toEqual({
      id: 'c1',
      status: 'REJECTED',
      code: ERROR_CODES.VALIDATION_FAILED,
      fields: [{ path: 'qty', code: 'invalid_type' }],
    });
  });

  it('a raw ZodError (thrown inside a service) is not a verdict: null, the batch stops', () => {
    expect(rejectionOf('c1', new ZodError([]))).toBeNull();
  });

  it('moves a details.fields list to fields and keeps the rest in details', () => {
    const error = new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
      fields: [{ path: 'occurredAt', code: 'custom' }],
      hint: 'x',
    });
    expect(rejectionOf('c1', error)).toEqual({
      id: 'c1',
      status: 'REJECTED',
      code: ERROR_CODES.VALIDATION_FAILED,
      fields: [{ path: 'occurredAt', code: 'custom' }],
      details: { hint: 'x' },
    });
  });

  it('keeps a non-array details.fields in details rather than dropping it', () => {
    const error = DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, { fields: 'qty', available: '1' });
    expect(rejectionOf('c1', error)).toEqual({
      id: 'c1',
      status: 'REJECTED',
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { fields: 'qty', available: '1' },
    });
  });

  it('a 5xx, a 401 or an unknown error is not a verdict', () => {
    expect(rejectionOf('c1', new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR))).toBeNull();
    expect(rejectionOf('c1', DomainException.unauthenticated())).toBeNull();
    expect(rejectionOf('c1', new Error('db down'))).toBeNull();
  });
});

describe('namedResult (Ruling T1b-b)', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it("TRANSFER_RECEIVE names its payload's transferId", () => {
    expect(namedResult('TRANSFER_RECEIVE', { transferId: id })).toBe(id);
  });

  it.each([[{}], [{ transferId: 123 }], [{ transferId: null }], [null], ['text']])(
    'a TRANSFER_RECEIVE payload %j with no string transferId names the sentinel, which no uuid equals',
    (payload) => {
      expect(namedResult('TRANSFER_RECEIVE', payload)).toBe(NO_TRANSFER_NAMED);
      expect(z.string().uuid().safeParse(NO_TRANSFER_NAMED).success).toBe(false);
    },
  );

  it('other types name nothing', () => {
    expect(namedResult('RECEIPT', { transferId: id })).toBeUndefined();
  });
});
