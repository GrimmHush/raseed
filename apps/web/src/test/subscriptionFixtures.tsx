import { reply } from './stubApi';

export const sub = (over: Record<string, unknown> = {}) => ({
  status: 'ACTIVE', planId: 'GROWTH', interval: 'MONTHLY', trialEndsAt: null, periodEndsAt: '2026-12-30T00:00:00.000Z',
  graceEndsAt: null, daysLeft: 20, writable: true, ...over,
});

export const TRIAL_2 = sub({ status: 'TRIALING', daysLeft: 2, trialEndsAt: '2026-12-06T00:00:00.000Z' });
export const GRACE_3 = sub({ status: 'GRACE', daysLeft: 3, graceEndsAt: '2026-12-07T00:00:00.000Z' });
export const READ_ONLY = sub({ status: 'READ_ONLY', daysLeft: null, writable: false });
export const CANCELLED = sub({ status: 'CANCELLED', daysLeft: null, writable: false });

/** `GET /me` as the API answers it, with the subscription (and so `writable`) a test wants. */
export const meReply = (subscription: unknown = sub(), extra: Record<string, unknown> = {}) =>
  reply(200, {
    id: 'u', name: 'Saif', role: 'MANAGEMENT',
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', backdateLimitDays: 7, timezone: 'Africa/Nairobi', subscription, ...extra },
  });

export const sessionAs = (role: string, homeProjectId: string | null = null) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
  });

export const READ_ONLY_REASON = 'Your subscription is read-only, so changes are turned off.';
