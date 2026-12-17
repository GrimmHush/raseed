import { Logger } from '@nestjs/common';
import type { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import type { EmailRegistry } from '../email/email.registry';
import type { PrismaService } from '../prisma/prisma.service';
import { BillingNoticesService } from './billing-notices.service';

/** M17c (C3): no Terms version published. */
const legalOff = { current: async () => null, latest: async () => null } as unknown as LegalVersionsProvider;
const report = jest.fn();
jest.mock('../common/errors/error-reporter', () => ({ getErrorReporter: () => ({ report: (...args: unknown[]) => report(...args) }) }));

describe('BillingNoticesService: a failed send logs the error class only (M16 L26, M16-i)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    report.mockClear();
  });

  it('a provider error that quotes the recipient leaves no address in the log', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const read = { notices: [{ id: 'n-1', kind: 'PRICE_CHANGE', content: () => ({ subject: 's', html: 'h', text: 't' }) }], recipients: [{ email: 'jane@example.co.ke', locale: 'en' }] };
    const prisma = { runInTenant: jest.fn().mockResolvedValueOnce(read).mockResolvedValue(undefined) } as unknown as PrismaService;
    const registry = { provider: () => ({ send: () => Promise.reject(new Error('rejected recipient jane@example.co.ke')) }) } as unknown as EmailRegistry;
    const service = new BillingNoticesService(prisma, new Clock(), registry, legalOff);

    await service.deliver('c-1', ['n-1'], 'req-1');

    expect(error).toHaveBeenCalledTimes(1);
    const logged = error.mock.calls[0]!.map(String).join(' ');
    expect(logged).toContain('company=c-1');
    expect(logged).not.toContain('@');
    expect(logged).not.toContain('jane');
    // M17 T7b: Sentry gets the class only, not the provider's message (which quotes the address).
    expect(report).toHaveBeenCalledTimes(1);
    const reported = report.mock.calls[0]![0] as Error;
    expect(reported.message).toBe('billing notice not sent: Error');
    expect(JSON.stringify([reported.message, reported.stack])).not.toContain('jane');
  });

  // M17 T7c: the non-Error branch (`lastError instanceof Error ? lastError.name : 'error'`).
  it.each([['a string', 'rejected recipient jane@example.co.ke'], ['a plain object', { detail: 'jane@example.co.ke' }]])(
    'a provider that rejects with %s logs the generic "error" and no address',
    async (_label, rejection) => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const read = { notices: [{ id: 'n-1', kind: 'PRICE_CHANGE', content: () => ({ subject: 's', html: 'h', text: 't' }) }], recipients: [{ email: 'jane@example.co.ke', locale: 'en' }] };
      const prisma = { runInTenant: jest.fn().mockResolvedValueOnce(read).mockResolvedValue(undefined) } as unknown as PrismaService;
      const registry = { provider: () => ({ send: () => Promise.reject(rejection) }) } as unknown as EmailRegistry;
      const service = new BillingNoticesService(prisma, new Clock(), registry, legalOff);

      await service.deliver('c-1', ['n-1'], 'req-1');

      expect(error).toHaveBeenCalledTimes(1);
      const logged = error.mock.calls[0]!.map(String).join(' ');
      expect(logged).toContain('company=c-1');
      expect(logged).toContain('error');
      expect(logged).not.toContain('@');
      expect(logged).not.toContain('jane');
      expect((report.mock.calls[0]![0] as Error).message).toBe('billing notice not sent: error');
    },
  );
});
