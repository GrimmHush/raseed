import { Logger } from '@nestjs/common';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import type { EmailRegistry } from '../email/email.registry';
import type { PrismaService } from '../prisma/prisma.service';
import { BillingNoticesService } from './billing-notices.service';

jest.mock('../common/errors/error-reporter', () => ({ getErrorReporter: () => ({ report: jest.fn() }) }));

describe('BillingNoticesService: a failed send logs the error class only (M16 L26, M16-i)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('a provider error that quotes the recipient leaves no address in the log', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const read = { notices: [{ id: 'n-1', kind: 'PRICE_CHANGE', content: () => ({ subject: 's', html: 'h', text: 't' }) }], recipients: [{ email: 'jane@example.co.ke', locale: 'en' }] };
    const prisma = { runInTenant: jest.fn().mockResolvedValueOnce(read).mockResolvedValue(undefined) } as unknown as PrismaService;
    const registry = { provider: () => ({ send: () => Promise.reject(new Error('rejected recipient jane@example.co.ke')) }) } as unknown as EmailRegistry;
    const service = new BillingNoticesService(prisma, new Clock(), registry, new LegalVersionsProvider());

    await service.deliver('c-1', ['n-1'], 'req-1');

    expect(error).toHaveBeenCalledTimes(1);
    const logged = error.mock.calls[0]!.map(String).join(' ');
    expect(logged).toContain('company=c-1');
    expect(logged).not.toContain('@');
    expect(logged).not.toContain('jane');
  });
});
