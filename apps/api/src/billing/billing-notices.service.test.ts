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

/**
 * M18 T3 (audit-carry B1, ruling M18-h): a PRICE_CHANGE notice reserved before a cancel was scheduled is held, not sent:
 * left unsent with the "cancel scheduled" warning. The positive control is the same row with no cancel scheduled.
 */
describe('BillingNoticesService.deliver: a price notice for a company with a scheduled cancel (B1)', () => {
  const NOW = new Date('2027-03-10T09:00:00.000Z');
  const DAY = 86_400_000;
  const clock = new (class extends Clock {
    override now() {
      return NOW;
    }
  })();
  afterEach(() => jest.restoreAllMocks());

  async function deliver(cancelsAt: Date | null) {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const price = (id: string, effectiveFrom: Date, monthly: number) => ({
      id,
      planId: 'BASIC',
      effectiveFrom,
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
      monthlyPriceKes: monthly,
      annualPriceKes: monthly * 10,
      extraSeatPriceKes: 2_000,
      extraProjectPriceKes: 5_000,
      monthlyPriceUsd: 90,
      annualPriceUsd: 900,
      extraSeatPriceUsd: 15,
      extraProjectPriceUsd: 40,
    });
    const rise = price('rise', new Date(NOW.getTime() + 40 * DAY), 12_000);
    const rows = [price('base', new Date(0), 10_000), rise];
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const db = {
      billingNotice: {
        findMany: jest.fn().mockImplementation(({ where }: { where: { kind?: string } }) =>
          Promise.resolve(
            where.kind === 'PRICE_CHANGE' ? [] : [{ id: 'n-1', companyId: 'c-1', kind: 'PRICE_CHANGE', key: rise.id, planPriceId: rise.id, reservedAt: NOW }],
          ),
        ),
        updateMany,
      },
      company: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Africa/Nairobi', createdAt: new Date('2026-01-01T00:00:00.000Z') }) },
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          planId: 'BASIC',
          interval: 'MONTHLY',
          status: 'ACTIVE',
          trialEndsAt: null,
          periodEndsAt: new Date(NOW.getTime() + 20 * DAY),
          graceEndsAt: null,
          cancelsAt,
        }),
      },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-1', email: 'm@example.test', locale: 'en' }]) },
      planPrice: {
        findFirst: jest.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(rows.find((r) => r.id === where.id) ?? null)),
        findMany: jest.fn().mockResolvedValue(rows),
      },
    };
    const prisma = { runInTenant: jest.fn().mockImplementation((_ctx: unknown, fn: (d: typeof db) => unknown) => fn(db)) } as unknown as PrismaService;
    const send = jest.fn().mockResolvedValue({ id: 'msg-1' });
    const registry = { provider: () => ({ send }) } as unknown as EmailRegistry;
    const result = await new BillingNoticesService(prisma, clock, registry, legalOff).deliver('c-1', ['n-1'], 'req-1');
    return { warn, send, updateMany, result };
  }

  it('cancel scheduled: no email, the row stays unsent, one "cancel scheduled" warning', async () => {
    const { warn, send, updateMany, result } = await deliver(new Date(NOW.getTime() + 20 * DAY));
    expect(send).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([expect.stringContaining('reason=cancel scheduled')]);
  });

  it('positive control, no cancel scheduled: the notice is sent and stamped', async () => {
    const { send, updateMany, warn } = await deliver(null);
    expect(send).toHaveBeenCalledTimes(1);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'n-1', sentAt: null }, data: { sentAt: NOW, recipients: 1 } });
    expect(warn).not.toHaveBeenCalled();
  });
});
