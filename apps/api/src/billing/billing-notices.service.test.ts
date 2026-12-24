import { Logger } from '@nestjs/common';
import type { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import { resetEnvCache } from '../config/env';
import type { EmailRegistry } from '../email/email.registry';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage } from '../tenancy/tenant-context';
import { EmailSendError } from '../email/email-provider';
import { BillingNoticesService, CANCELLATION_SEND_CONCURRENCY } from './billing-notices.service';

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
    // M18 (carry O3): the row's kind is a tag, so Sentry groups notice failures by kind.
    expect(report.mock.calls[0]![1]).toEqual({ companyId: 'c-1', requestId: 'req-1', kind: 'PRICE_CHANGE' });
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

/** M18 (carry O3): each failure path reports the notice kind it was sending (ErrorReportContext.kind). */
describe('BillingNoticesService: a failure is reported with its notice kind (carry O3)', () => {
  const broken = () => ({ runInTenant: jest.fn().mockRejectedValue(new TypeError('db down')) }) as unknown as PrismaService;
  const registry = { provider: () => ({ send: jest.fn() }) } as unknown as EmailRegistry;
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => {
    jest.restoreAllMocks();
    report.mockClear();
  });
  const kinds = () => report.mock.calls.map((call) => (call[1] as { kind?: string }).kind);

  it('a receipt that cannot be read: PAYMENT_RECEIVED', async () => {
    await new BillingNoticesService(broken(), new Clock(), registry, legalOff).sendReceipt('c-1', 'p-1', 'req-1');
    expect(kinds()).toEqual(['PAYMENT_RECEIVED']);
  });

  it('a delivery whose rows cannot be read: delivery (the kinds are not known yet)', async () => {
    await new BillingNoticesService(broken(), new Clock(), registry, legalOff).deliver('c-1', ['n-1'], 'req-1');
    expect(kinds()).toEqual(['delivery']);
  });

  it('T11 review M6: a terms send that fails, and its send log that cannot be stamped: TERMS_CHANGE at both call sites', async () => {
    const saved = { ...process.env };
    // The link is built from PUBLIC_WEB_URL (getEnv), so the env must parse.
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://u:p@localhost/db',
      MIGRATION_DATABASE_URL: 'postgresql://u:p@localhost/db',
      AUTH_DATABASE_URL: 'postgresql://u:p@localhost/db',
      PLATFORM_DATABASE_URL: 'postgresql://u:p@localhost/db',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      PLATFORM_JWT_SECRET: 'p'.repeat(32),
      CORS_ORIGINS: 'http://localhost:5173',
      PUBLIC_WEB_URL: 'http://localhost:5173',
      MAIL_FROM: 'no-reply@raseed.local',
    });
    resetEnvCache();
    try {
      const error = Logger.prototype.error as jest.Mock;
      const legal = {
        find: jest.fn().mockResolvedValue({ version: '2027-01', effectiveAt: new Date('2027-01-01T00:00:00.000Z'), isMaterial: false, summaryEn: 's', summaryAr: 's' }),
      } as unknown as LegalVersionsProvider;
      // The company read answers; the send-log stamp after the failed send cannot be written.
      const prisma = { runInTenant: jest.fn().mockResolvedValueOnce({ timezone: 'Africa/Nairobi' }).mockRejectedValue(new TypeError('db down')) } as unknown as PrismaService;
      const failing = { provider: () => ({ send: jest.fn().mockRejectedValue(new Error('rejected a@example.co.ke')) }) } as unknown as EmailRegistry;
      await new BillingNoticesService(prisma, new Clock(), failing, legal).deliverTerms('c-1', 'n-1', '2027-01', [{ id: 'u-1', email: 'a@example.co.ke', locale: 'en' }], 'req-1');
      expect(kinds()).toEqual(['TERMS_CHANGE', 'TERMS_CHANGE']);
      const lines = error.mock.calls.map((args) => String(args[0]));
      expect(lines).toEqual([
        'billing notice not sent company=c-1 TERMS_CHANGE send log version=2027-01',
        'billing notice not sent company=c-1 TERMS_CHANGE version=2027-01',
      ]);
    } finally {
      process.env = saved;
      resetEnvCache();
    }
  });

  it('a terms notice whose delivery fails before any send: TERMS_CHANGE', async () => {
    const legal = { find: jest.fn().mockRejectedValue(new TypeError('gone')) } as unknown as LegalVersionsProvider;
    await new BillingNoticesService(broken(), new Clock(), registry, legal).deliverTerms('c-1', 'n-1', '2027-01', [{ id: 'u-1', email: 'a@example.co.ke', locale: 'en' }], 'req-1');
    expect(kinds()).toEqual(['TERMS_CHANGE']);
  });
});

/**
 * M18 T3 (audit-carry B1; owner ruling 2026-12-17, D-166): a PRICE_CHANGE notice for a company with a scheduled cancel
 * is sent and stamped, but without the expected renewal date and with the line that a renewal pays the new price. The
 * positive control is the same row with no cancel scheduled: the expected date, no such line.
 */
describe('BillingNoticesService.deliver: a price notice for a company with a scheduled cancel (B1, owner ruling)', () => {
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

  const RENEW_LINE = 'Your subscription is set to end; if you renew, the new price applies.';

  it('cancel scheduled: sent and stamped, without the expected renewal date, with the renewal line', async () => {
    const { send, updateMany, warn } = await deliver(new Date(NOW.getTime() + 20 * DAY));
    expect(send).toHaveBeenCalledTimes(1);
    const text = String((send.mock.calls[0]![0] as { text: string }).text);
    expect(text).toContain(RENEW_LINE);
    expect(text).not.toContain('expected to be');
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'n-1', sentAt: null }, data: { sentAt: NOW, recipients: 1 } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('positive control, no cancel scheduled: sent with the expected renewal date and no renewal line', async () => {
    const { send, updateMany, warn } = await deliver(null);
    expect(send).toHaveBeenCalledTimes(1);
    const text = String((send.mock.calls[0]![0] as { text: string }).text);
    expect(text).toContain("For you, that's expected to be ");
    expect(text).not.toContain(RENEW_LINE);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'n-1', sentAt: null }, data: { sentAt: NOW, recipients: 1 } });
    expect(warn).not.toHaveBeenCalled();
  });
});

/**
 * M18 (ruling M18-g, D-168): the cancellation email. Everything is read when it is prepared (in the cancel's
 * transaction); the answered send only calls the provider, once per manager in their own locale, and never throws.
 */
describe('BillingNoticesService.prepareCancellation (M18-g)', () => {
  const CANCELLED_AT = new Date('2027-03-10T09:00:00.000Z');
  // 21:30 UTC on the 31st is already 1 April in Nairobi: the day is the company's.
  const ENDS_AT = new Date('2027-03-31T21:30:00.000Z');
  const MANAGERS = [
    { id: 'u-1', email: 'en@example.co.ke', locale: 'en' },
    { id: 'u-2', email: 'ar@example.co.ke', locale: 'ar' },
  ];
  afterEach(() => {
    jest.restoreAllMocks();
    report.mockClear();
  });

  function arrange(send: jest.Mock, managers: { id: string; email: string; locale: string }[] = MANAGERS) {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const findMany = jest.fn().mockResolvedValue(managers);
    const db = { company: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Africa/Nairobi' }) }, user: { findMany } };
    const registry = { provider: () => ({ send }) } as unknown as EmailRegistry;
    const service = new BillingNoticesService({} as PrismaService, new Clock(), registry, legalOff);
    const pause = jest.spyOn(service, 'retryPause').mockResolvedValue(undefined);
    const prepare = (endsAt: Date | null) =>
      tenantStorage.run({ companyId: 'c-1', userId: 'u-1', role: 'MANAGEMENT', homeProjectId: null, requestId: 'req-1', db } as never, () =>
        service.prepareCancellation(db as never, { subscriptionId: 's-1', cancelledAt: CANCELLED_AT, endsAt }),
      );
    return { prepare, findMany, pause };
  }

  it('reads the active managers with an email when prepared, sends nothing until run, then one email each in their locale', async () => {
    const send = jest.fn().mockResolvedValue({ id: 'x' });
    const { prepare, findMany } = arrange(send);
    const notify = await prepare(ENDS_AT);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { role: 'MANAGEMENT', active: true, email: { not: null } } }));
    expect(send).not.toHaveBeenCalled();
    await notify();
    expect(send.mock.calls.map(([m]) => ({ to: m.to, subject: m.subject, key: m.idempotencyKey }))).toEqual([
      { to: 'en@example.co.ke', subject: 'Your Raseed Stock subscription is set to end', key: 'cancellation:s-1:2027-03-10T09:00:00.000Z:u-1' },
      { to: 'ar@example.co.ke', subject: 'اشتراكك في رصيد ستوك مُعدّ للانتهاء', key: 'cancellation:s-1:2027-03-10T09:00:00.000Z:u-2' },
    ]);
    expect(send.mock.calls[0]![0].text).toContain('until 2027-04-01');
  });

  it('a cancel that took effect at once says today', async () => {
    const send = jest.fn().mockResolvedValue({ id: 'x' });
    const notify = await arrange(send).prepare(null);
    await notify();
    expect(send.mock.calls.map(([m]) => m.subject)).toEqual(['Your Raseed Stock subscription has been cancelled', 'أُلغي اشتراكك في رصيد ستوك']);
  });

  it('a failed send is logged and reported by class only, not retried, and the other manager still gets theirs', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const send = jest.fn().mockRejectedValueOnce(new Error('rejected en@example.co.ke')).mockResolvedValue({ id: 'x' });
    const notify = await arrange(send).prepare(ENDS_AT);
    await expect(notify()).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0].to).toBe('ar@example.co.ke');
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0]!.map(String).join(' ')).not.toContain('@');
    expect((report.mock.calls[0]![0] as Error).message).toBe('billing notice not sent: Error');
    expect(report.mock.calls[0]![1]).toEqual({ companyId: 'c-1', requestId: 'req-1', kind: 'CANCELLATION' });
  });

  it('a send refused 429 is retried once after the pause, with the same idempotency key (FR-M3, checklist 16)', async () => {
    const send = jest
      .fn()
      .mockRejectedValueOnce(new EmailSendError('rate limited', 429, 1_500))
      .mockResolvedValue({ id: 'x' });
    const { prepare, pause } = arrange(send, [MANAGERS[0]!]);
    const notify = await prepare(ENDS_AT);
    await notify();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]![0]).toEqual(send.mock.calls[0]![0]);
    expect(send.mock.calls[1]![0].idempotencyKey).toBe('cancellation:s-1:2027-03-10T09:00:00.000Z:u-1');
    expect(pause).toHaveBeenCalledWith(1_500);
    expect(report).not.toHaveBeenCalled();
  });

  it(`sends at most ${CANCELLATION_SEND_CONCURRENCY} at a time, every manager once`, async () => {
    const managers = ['a', 'b', 'c', 'd', 'e'].map((x) => ({ id: `u-${x}`, email: `${x}@example.co.ke`, locale: 'en' }));
    let inFlight = 0;
    let most = 0;
    const send = jest.fn(async (_msg: { to: string }) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return { id: 'x' };
    });
    const notify = await arrange(send, managers).prepare(ENDS_AT);
    await notify();
    expect(most).toBe(CANCELLATION_SEND_CONCURRENCY);
    expect(send.mock.calls.map(([m]) => m.to)).toEqual(managers.map((m) => m.email));
  });

  it('with no email provider nothing is read for sending and the answer is a no-op', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new BillingNoticesService({} as PrismaService, new Clock(), { provider: () => null } as unknown as EmailRegistry, legalOff);
    const db = { company: { findFirst: jest.fn() }, user: { findMany: jest.fn() } };
    const notify = await tenantStorage.run({ companyId: 'c-1', db } as never, () =>
      service.prepareCancellation(db as never, { subscriptionId: 's-1', cancelledAt: CANCELLED_AT, endsAt: null }),
    );
    await expect(notify()).resolves.toBeUndefined();
    expect(db.user.findMany).not.toHaveBeenCalled();
  });
});
