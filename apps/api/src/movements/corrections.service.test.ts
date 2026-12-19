import type { ArgumentsHost } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { ZodError } from 'zod';
import { AllExceptionsFilter } from '../common/errors/all-exceptions.filter';
import type { ErrorReporter } from '../common/errors/error-reporter';
import { parseReplacementFor } from './corrections.service';

const PROJECT = '00000000-0000-4000-8000-000000000001';

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('expected a throw');
}

describe('parseReplacementFor: a replacement that fails its schema (M25, zod 4)', () => {
  const error = () => thrownBy(() => parseReplacementFor({ type: 'RECEIPT', projectId: PROJECT }, { projectId: PROJECT, qty: 5 }));

  it('throws a real Error that is still a ZodError, with every path under replacement.', () => {
    const e = error();
    // zod 4's `new ZodError()` is not an Error; zod 3's was, and so is zod 4's ZodRealError.
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(ZodError);
    expect((e as ZodError).issues.map((i) => i.path.join('.'))).toEqual(['replacement.itemId', 'replacement.qty', 'replacement.occurredAt']);
  });

  it('is rendered by AllExceptionsFilter as 422 VALIDATION_FAILED on those paths', () => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ requestId: 'req-1', method: 'POST', url: '/movements/x/correct', route: { path: '/x' }, baseUrl: '' }),
      }),
    } as unknown as ArgumentsHost;
    const filter = new AllExceptionsFilter({ error: jest.fn(), warn: jest.fn() } as never, { report: jest.fn() } as unknown as ErrorReporter);
    filter.catch(error(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.UNPROCESSABLE_ENTITY);
    expect(json).toHaveBeenCalledWith({
      requestId: 'req-1',
      code: 'VALIDATION_FAILED',
      details: {
        fields: [
          { path: 'replacement.itemId', code: 'invalid_type' },
          { path: 'replacement.qty', code: 'invalid_type' },
          { path: 'replacement.occurredAt', code: 'invalid_type' },
        ],
      },
    });
  });
});
