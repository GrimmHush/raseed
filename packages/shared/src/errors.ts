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
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
