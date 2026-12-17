import { Logger, type CallHandler, type ExecutionContext } from '@nestjs/common';
import { lastValueFrom, Observable, throwError } from 'rxjs';
import { AfterCommitEffect, AfterCommitInterceptor } from './after-commit';

/** M18 (ruling M18-g, D-168): the answer whose effect runs once the request's transaction has committed. */
describe('AfterCommitInterceptor with an AfterCommitEffect', () => {
  const context = {
    switchToHttp: () => ({ getRequest: () => ({ requestId: 'req-1' }), getResponse: () => ({ set: jest.fn() }) }),
  } as unknown as ExecutionContext;
  const interceptor = new AfterCommitInterceptor();

  /** The inner handler as TenantTransactionInterceptor presents it: it emits only once the transaction committed. */
  const committing = (order: string[], value: unknown): CallHandler => ({
    handle: () =>
      new Observable((subscriber) => {
        order.push('committed');
        subscriber.next(value);
        subscriber.complete();
      }),
  });

  afterEach(() => jest.restoreAllMocks());

  it('runs the effect once, after the inner observable emitted, then answers the value', async () => {
    const order: string[] = [];
    const effect = jest.fn(async () => void order.push('effect'));
    const answer = new AfterCommitEffect({ ok: true }, effect);
    const out = interceptor.intercept(context, committing(order, answer));
    expect(effect).not.toHaveBeenCalled(); // nothing runs before the subscription (the handler and its transaction)
    await expect(lastValueFrom(out)).resolves.toEqual({ ok: true });
    expect(effect).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['committed', 'effect']);
  });

  it('never runs the effect when the inner observable errors (the transaction rolled back)', async () => {
    const effect = jest.fn();
    // The handler built the effect, but the transaction then failed: the error is what reaches the interceptor.
    void new AfterCommitEffect({ ok: true }, effect);
    const out = interceptor.intercept(context, { handle: () => throwError(() => new Error('rolled back')) });
    await expect(lastValueFrom(out)).rejects.toThrow('rolled back');
    expect(effect).not.toHaveBeenCalled();
  });

  it('a throwing or rejecting effect still answers the value, logged by its error class only', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    class ProviderDown extends Error {
      override name = 'ProviderDown';
    }
    const throwing = new AfterCommitEffect('saved', () => {
      throw new ProviderDown('to someone@example.com');
    });
    await expect(lastValueFrom(interceptor.intercept(context, { handle: () => new Observable((s) => (s.next(throwing), s.complete())) }))).resolves.toBe('saved');
    const rejecting = new AfterCommitEffect('saved too', () => Promise.reject(new ProviderDown('to someone@example.com')));
    await expect(lastValueFrom(interceptor.intercept(context, { handle: () => new Observable((s) => (s.next(rejecting), s.complete())) }))).resolves.toBe('saved too');
    expect(logged).toHaveBeenCalledTimes(2);
    for (const call of logged.mock.calls) {
      expect(call).toEqual(['[req-1] an after-commit effect failed', 'ProviderDown']);
      expect(JSON.stringify(call)).not.toContain('example.com');
    }
  });

  it('any other value passes through untouched', async () => {
    const order: string[] = [];
    await expect(lastValueFrom(interceptor.intercept(context, committing(order, { plain: 1 })))).resolves.toEqual({ plain: 1 });
  });
});
