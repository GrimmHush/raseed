export const Role = {
  STOREKEEPER: 'STOREKEEPER',
  ACCOUNTANT: 'ACCOUNTANT',
  STORES_MANAGER: 'STORES_MANAGER',
  MANAGEMENT: 'MANAGEMENT',
} as const;
export type RoleValue = (typeof Role)[keyof typeof Role];

/** Roles that see every project in the company (HANDOVER section 4). */
export const COMPANY_WIDE_ROLES: readonly RoleValue[] = [Role.STORES_MANAGER, Role.MANAGEMENT];

export const SubscriptionStatus = {
  TRIALING: 'TRIALING',
  ACTIVE: 'ACTIVE',
  GRACE: 'GRACE',
  READ_ONLY: 'READ_ONLY',
  CANCELLED: 'CANCELLED',
} as const;
export type SubscriptionStatusValue = (typeof SubscriptionStatus)[keyof typeof SubscriptionStatus];

export const BillingInterval = { MONTHLY: 'MONTHLY', ANNUAL: 'ANNUAL' } as const;
export type BillingIntervalValue = (typeof BillingInterval)[keyof typeof BillingInterval];

export const ProjectStatus = { ACTIVE: 'ACTIVE', ARCHIVED: 'ARCHIVED' } as const;
export type ProjectStatusValue = (typeof ProjectStatus)[keyof typeof ProjectStatus];

export const PlanId = {
  BASIC: 'BASIC',
  PROFESSIONAL: 'PROFESSIONAL',
  ENTERPRISE: 'ENTERPRISE',
} as const;
export type PlanIdValue = (typeof PlanId)[keyof typeof PlanId];

export const Locale = { EN: 'en', AR: 'ar' } as const;
export type LocaleValue = (typeof Locale)[keyof typeof Locale];
export const LOCALES: readonly LocaleValue[] = [Locale.EN, Locale.AR];
export const RTL_LOCALES: readonly LocaleValue[] = [Locale.AR];

export function dirFor(locale: LocaleValue): 'rtl' | 'ltr' {
  return RTL_LOCALES.includes(locale) ? 'rtl' : 'ltr';
}

/** Trial length in days (HANDOVER section 6). */
export const TRIAL_DAYS = 7;
/** Grace period in days after a missed renewal (HANDOVER section 6). */
export const GRACE_DAYS = 5;
/** Seats included with every project (HANDOVER section 5). */
export const SEATS_PER_PROJECT = 3;
