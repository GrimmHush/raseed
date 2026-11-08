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

export const MovementType = {
  OPENING_BALANCE: 'OPENING_BALANCE',
  RECEIPT: 'RECEIPT',
  ISSUE: 'ISSUE',
  RETURN_FROM_SITE: 'RETURN_FROM_SITE',
  RETURN_TO_SUPPLIER: 'RETURN_TO_SUPPLIER',
  TRANSFER_OUT: 'TRANSFER_OUT',
  TRANSFER_IN: 'TRANSFER_IN',
  ADJUSTMENT: 'ADJUSTMENT',
  VOID: 'VOID',
} as const;
export type MovementTypeValue = (typeof MovementType)[keyof typeof MovementType];

export const MovementDirection = { IN: 'IN', OUT: 'OUT' } as const;
export type MovementDirectionValue = (typeof MovementDirection)[keyof typeof MovementDirection];

// A Record keyed by MovementTypeValue, not a switch with a default: adding a type
// without deciding its direction is then a compile error rather than a silent IN.
const FIXED_DIRECTION: Record<MovementTypeValue, MovementDirectionValue | null> = {
  OPENING_BALANCE: MovementDirection.IN,
  RECEIPT: MovementDirection.IN,
  ISSUE: MovementDirection.OUT,
  RETURN_FROM_SITE: MovementDirection.IN,
  RETURN_TO_SUPPLIER: MovementDirection.OUT,
  TRANSFER_OUT: MovementDirection.OUT,
  TRANSFER_IN: MovementDirection.IN,
  ADJUSTMENT: null,
  VOID: null,
};

/** The direction a type fixes, or null when it depends on the row (ADJUSTMENT, VOID). See D-010. */
export function fixedDirectionOf(type: MovementTypeValue): MovementDirectionValue | null {
  return FIXED_DIRECTION[type];
}

export const ReturnReason = {
  EXCESS: 'EXCESS',
  DAMAGED: 'DAMAGED',
  NOT_MATCHING_SPEC: 'NOT_MATCHING_SPEC',
  OTHER: 'OTHER',
} as const;
export type ReturnReasonValue = (typeof ReturnReason)[keyof typeof ReturnReason];

/** HANDOVER section 7.2: back-dating beyond this needs STORES_MANAGER. */
export const DEFAULT_BACKDATE_LIMIT_DAYS = 7;

/** The three types M1 exposes over HTTP. The engine handles all nine (see the M1 plan). */
export const M1_MOVEMENT_TYPES: readonly MovementTypeValue[] = [
  MovementType.OPENING_BALANCE,
  MovementType.RECEIPT,
  MovementType.ISSUE,
];
