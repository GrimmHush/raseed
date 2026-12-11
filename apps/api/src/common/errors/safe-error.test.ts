import { safeTrace, toSafeError } from './safe-error';

class PrismaClientValidationError extends Error {
  override name = 'PrismaClientValidationError';
}
class PrismaClientKnownRequestError extends Error {
  override name = 'PrismaClientKnownRequestError';
  constructor(message: string, readonly code: string, readonly meta?: unknown) {
    super(message);
  }
}

const validationMessage =
  'Invalid `prisma.customer.create()` invocation:\n{\n  data: {\n    name: "Wanjiru Kamau",\n    phone: "+254712345678"\n  }\n}\nArgument `x` is missing.';

describe('toSafeError', () => {
  it('returns a non-Prisma error and non-errors unchanged', () => {
    const e = new Error('boom a@b.co');
    expect(toSafeError(e)).toBe(e);
    expect(toSafeError('str')).toBe('str');
    expect(toSafeError(undefined)).toBeUndefined();
  });

  it('reduces a validation error to its class name, dropping the argument values', () => {
    const out = toSafeError(new PrismaClientValidationError(validationMessage)) as Error;
    expect(out.name).toBe('PrismaClientValidationError');
    expect(out.message).toBe('PrismaClientValidationError');
    const all = `${out.message}${out.stack}`;
    for (const secret of ['Wanjiru', '254712345678', 'prisma.customer.create']) expect(all).not.toContain(secret);
    expect(out.stack).toMatch(/\n\s+at /);
  });

  it('keeps the code and the target field names of a known request error, not its other meta', () => {
    const err = new PrismaClientKnownRequestError(validationMessage, 'P2002', { target: ['email', 'companyId'], cause: 'Wanjiru Kamau' });
    const out = toSafeError(err) as Error & { meta?: unknown };
    expect(out.message).toBe('PrismaClientKnownRequestError code=P2002 target=email,companyId');
    expect(out.meta).toBeUndefined();
    expect(`${out.message}${out.stack}`).not.toContain('Wanjiru');
  });
});

describe('safeTrace (the stack string a Nest Logger.error(message, trace) call takes)', () => {
  it('is the reduced stack of a Prisma error: class and code, frames, no argument values', () => {
    const err = new PrismaClientKnownRequestError(validationMessage, 'P2002', { target: ['phone'] });
    const trace = safeTrace(err);
    expect(trace.startsWith('PrismaClientKnownRequestError: PrismaClientKnownRequestError code=P2002 target=phone')).toBe(true);
    expect(trace).toMatch(/\n\s+at /);
    for (const secret of ['Wanjiru', '254712345678', 'prisma.customer.create']) expect(trace).not.toContain(secret);
  });

  it('is the stack of any other error, the message when there is no stack, and String() of a non-error', () => {
    const e = new Error('boom');
    expect(safeTrace(e)).toBe(e.stack);
    const noStack = new Error('no stack');
    noStack.stack = undefined;
    expect(safeTrace(noStack)).toBe('no stack');
    expect(safeTrace('plain')).toBe('plain');
    expect(safeTrace(42)).toBe('42');
  });
});
