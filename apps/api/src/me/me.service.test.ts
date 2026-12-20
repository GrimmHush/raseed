import type { AuditService } from '../audit/audit.service';
import type { AuthService } from '../auth/auth.service';
import type { CurrentSubscription, SubscriptionService } from '../billing/subscription.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { Clock } from '../common/clock';
import { getEnv } from '../config/env';
import { MeService } from './me.service';

jest.mock('../config/env', () => ({ getEnv: jest.fn(() => ({})) }));

/**
 * M18 T5 (D-169): the `GET /me` and `PATCH /me/locale` logic moved out of MeController unchanged. These pin what moved:
 * the order (the subscription is resolved, and so written through, before the user is read), the select that keeps
 * secrets out, the reported shape, and the locale change's audit row. me.e2e-spec.ts stays the behaviour net.
 */
const USER = '00000000-0000-4000-8000-0000000000a1';
const COMPANY = '00000000-0000-4000-8000-0000000000c1';

const userRow = {
  id: USER,
  name: 'Amina',
  email: 'amina@example.test',
  phone: null,
  role: 'MANAGEMENT',
  locale: 'en',
  homeProjectId: null,
  mustChangePassword: false,
  emailVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
  mfaEnabled: true,
  company: { id: COMPANY, name: 'Co', defaultLocale: 'en', backdateLimitDays: 7, timezone: 'Africa/Nairobi', currency: 'KES' },
};

const current = {
  id: 'sub-1',
  status: 'TRIALING',
  planId: 'BASIC',
  interval: 'MONTHLY',
  trialEndsAt: new Date('2026-12-20T00:00:00.000Z'),
  periodEndsAt: null,
  graceEndsAt: null,
  daysLeft: 3,
  cancelledAt: null,
} as unknown as CurrentSubscription;

function setup(sub: CurrentSubscription | null = current) {
  const calls: string[] = [];
  const db = {
    user: {
      findUniqueOrThrow: jest.fn(async (args: { select: Record<string, unknown> }) => {
        calls.push('user.findUniqueOrThrow');
        return args.select.company ? userRow : { locale: 'en' };
      }),
      update: jest.fn(async () => {
        calls.push('user.update');
        return { id: USER, locale: 'ar' };
      }),
    },
  };
  const subscriptions = {
    current: jest.fn(async () => {
      calls.push('subscriptions.current');
      return sub;
    }),
  };
  const auth = {
    trialVerification: jest.fn(async () => {
      calls.push('auth.trialVerification');
      return 'available' as const;
    }),
  };
  const audit = {
    record: jest.fn(async () => {
      calls.push('audit.record');
    }),
  };
  const service = new MeService(
    { db } as unknown as PrismaService,
    audit as unknown as AuditService,
    subscriptions as unknown as SubscriptionService,
    auth as unknown as AuthService,
    { now: () => new Date('2027-01-01T00:00:00.000Z') } as Clock,
  );
  return { service, db, subscriptions, auth, audit, calls };
}

describe('MeService.me (GET /me)', () => {
  it('resolves the subscription first, then reads the user, then the trial-verification key', async () => {
    const { service, calls } = setup();
    await service.me(USER);
    expect(calls).toEqual(['subscriptions.current', 'user.findUniqueOrThrow', 'auth.trialVerification']);
  });

  it('never selects the password hash or the session version', async () => {
    const { service, db } = setup();
    await service.me(USER);
    const args = db.user.findUniqueOrThrow.mock.calls[0]?.[0] as { where: unknown; select: Record<string, unknown> };
    expect(args.where).toEqual({ id: USER });
    expect(Object.keys(args.select)).not.toContain('passwordHash');
    expect(Object.keys(args.select)).not.toContain('sessionVersion');
  });

  it('reports emailVerified and mfaEnrolled, not the instant or the column, and the subscription in its wire shape', async () => {
    const { service, db, auth } = setup();
    const me = await service.me(USER);
    expect(auth.trialVerification).toHaveBeenCalledWith(db, USER, current);
    expect(me).not.toHaveProperty('emailVerifiedAt');
    expect(me).not.toHaveProperty('mfaEnabled');
    expect(me).toMatchObject({ id: USER, emailVerified: true, mfaEnrolled: true, trialVerification: 'available' });
    expect(me.company.subscription).toEqual({
      status: 'TRIALING',
      planId: 'BASIC',
      interval: 'MONTHLY',
      trialEndsAt: current.trialEndsAt,
      periodEndsAt: null,
      graceEndsAt: null,
      daysLeft: 3,
      writable: true,
    });
  });

  it('the answer carries maintenance from the environment, and null when unset', async () => {
    const { service } = setup();
    expect((await service.me(USER)).maintenance).toBeNull();
    (getEnv as jest.Mock).mockReturnValueOnce({ MAINTENANCE_STARTS_AT: '2027-01-10T21:00:00+03:00', MAINTENANCE_ENDS_AT: '2027-01-10T23:00:00+03:00' });
    expect((await service.me(USER)).maintenance).toEqual({ startsAt: '2027-01-10T18:00:00.000Z', endsAt: '2027-01-10T20:00:00.000Z' });
  });

  it('reports a null subscription as null', async () => {
    const { service } = setup(null);
    const me = await service.me(USER);
    expect(me.company.subscription).toBeNull();
  });
});

describe('MeService.setLocale (PATCH /me/locale)', () => {
  it('updates the locale and writes one USER_LOCALE_CHANGED row with the before and after', async () => {
    const { service, db, audit, calls } = setup();
    const after = await service.setLocale(USER, 'ar');
    expect(after).toEqual({ id: USER, locale: 'ar' });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: USER }, data: { locale: 'ar' }, select: { id: true, locale: true } });
    expect(audit.record).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith({
      action: 'USER_LOCALE_CHANGED',
      entity: 'User',
      entityId: USER,
      before: { locale: 'en' },
      after: { locale: 'ar' },
    });
    expect(calls).toEqual(['user.findUniqueOrThrow', 'user.update', 'audit.record']);
  });
});
