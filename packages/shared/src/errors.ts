/**
 * Stable API error codes (HANDOVER section 12). The web app translates these;
 * the API never returns a user-facing sentence.
 *
 * Renaming a code is a breaking change -- an offline client may hold a queued
 * command whose failure it will report using the old code. Add, never rename.
 */
export const ERROR_CODES = {
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  FORBIDDEN: 'FORBIDDEN',
  INTERNAL: 'INTERNAL',
  /**
   * HTTP 429. The caller is being rate limited (login and signup, D-008). A
   * distinct code because the user must be told to wait, not that the service
   * broke: without it a throttled response renders as INTERNAL and reads as an
   * outage rather than a lockout.
   */
  RATE_LIMITED: 'RATE_LIMITED',

  EMAIL_TAKEN: 'EMAIL_TAKEN',
  PHONE_TAKEN: 'PHONE_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  SESSION_REPLACED: 'SESSION_REPLACED',
  CONTACT_REQUIRED: 'CONTACT_REQUIRED',

  PLAN_PROJECT_LIMIT: 'PLAN_PROJECT_LIMIT',
  SEAT_LIMIT: 'SEAT_LIMIT',
  SUBSCRIPTION_READ_ONLY: 'SUBSCRIPTION_READ_ONLY',

  TENANT_CONTEXT_MISSING: 'TENANT_CONTEXT_MISSING',

  ITEM_CODE_TAKEN: 'ITEM_CODE_TAKEN',
  ITEM_CODE_IMMUTABLE: 'ITEM_CODE_IMMUTABLE',
  ITEM_INACTIVE: 'ITEM_INACTIVE',
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  PROJECT_ARCHIVED: 'PROJECT_ARCHIVED',
  BACKDATE_NOT_ALLOWED: 'BACKDATE_NOT_ALLOWED',
  PRICE_NOT_ALLOWED: 'PRICE_NOT_ALLOWED',
  /**
   * The movement is not a receipt awaiting a price: it is an issue, or a receipt priced on
   * entry, or one already priced. Named for the precondition rather than for one of the three
   * ways of failing it -- "already set" is wrong for two of them. Renamed from
   * PRICE_ALREADY_SET while no client had shipped and before the M5 offline outbox could hold
   * a queued command reporting the old name.
   */
  PRICE_NOT_PENDING: 'PRICE_NOT_PENDING',
  PROJECT_NAME_TAKEN: 'PROJECT_NAME_TAKEN',
  CATEGORY_NAME_TAKEN: 'CATEGORY_NAME_TAKEN',
  HOME_PROJECT_REQUIRED: 'HOME_PROJECT_REQUIRED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
