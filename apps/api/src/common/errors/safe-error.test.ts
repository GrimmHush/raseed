import { toSafeError } from './safe-error';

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
