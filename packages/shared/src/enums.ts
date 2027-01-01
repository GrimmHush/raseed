export const Role = {
  STOREKEEPER: 'STOREKEEPER',
  ACCOUNTANT: 'ACCOUNTANT',
  STORES_MANAGER: 'STORES_MANAGER',
  MANAGEMENT: 'MANAGEMENT',
} as const;
export type RoleValue = (typeof Role)[keyof typeof Role];

/** Roles that see every project in the company (HANDOVER section 4). */
export const COMPANY_WIDE_ROLES: readonly RoleValue[] = [Role.STORES_MANAGER, Role.MANAGEMENT];

/**
 * Who may list returnable issues: `GET /movements/returnable-issues` and the offline reference
 * snapshot's copy of it (D-045). One list, so the two cannot drift.
 */
export const RETURNABLE_ISSUE_READERS: readonly RoleValue[] = [Role.STOREKEEPER, Role.STORES_MANAGER];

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

/** D-050: what an invoice pays for. Mirrors the Prisma enum. */
export const InvoiceKind = {
  SUBSCRIPTION: 'SUBSCRIPTION',
  UPGRADE: 'UPGRADE',
  EXTRA_SEAT: 'EXTRA_SEAT',
  EXTRA_PROJECT: 'EXTRA_PROJECT',
  SETUP_FEE: 'SETUP_FEE',
} as const;
export type InvoiceKindValue = (typeof InvoiceKind)[keyof typeof InvoiceKind];

export const InvoiceStatus = { OPEN: 'OPEN', PAID: 'PAID', VOID: 'VOID' } as const;
export type InvoiceStatusValue = (typeof InvoiceStatus)[keyof typeof InvoiceStatus];

export const PaymentMethod = {
  MPESA: 'MPESA',
  CARD: 'CARD',
  BANK_TRANSFER: 'BANK_TRANSFER',
  OTHER: 'OTHER',
} as const;
export type PaymentMethodValue = (typeof PaymentMethod)[keyof typeof PaymentMethod];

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

// TRIAL_DAYS and GRACE_DAYS live in subscription.ts beside the state machine (D-048).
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

/** The movement types created through the entry endpoints (VOID and the transfer pair have their own flows). */
export const ENTRY_MOVEMENT_TYPES: readonly MovementTypeValue[] = [
  MovementType.RECEIPT,
  MovementType.ISSUE,
  MovementType.RETURN_FROM_SITE,
  MovementType.RETURN_TO_SUPPLIER,
  MovementType.ADJUSTMENT,
  MovementType.OPENING_BALANCE,
];

/** Types a void or correction may target. Excludes VOID itself and the transfer pair, which move as a unit. */
export const CORRECTABLE_TYPES: readonly MovementTypeValue[] = [
  MovementType.OPENING_BALANCE,
  MovementType.RECEIPT,
  MovementType.ISSUE,
  MovementType.RETURN_FROM_SITE,
  MovementType.RETURN_TO_SUPPLIER,
  MovementType.ADJUSTMENT,
];

/** Hours after recording during which the author may void or correct directly. */
export const EDIT_WINDOW_HOURS = 24;

export const TransferStatus = {
  DISPATCHED: 'DISPATCHED',
  RECEIVED: 'RECEIVED',
  PARTIALLY_RECEIVED: 'PARTIALLY_RECEIVED',
  CANCELLED: 'CANCELLED',
} as const;
export type TransferStatusValue = (typeof TransferStatus)[keyof typeof TransferStatus];

/** M38 (D-243): a stock count is counted while OPEN; POSTED wrote its adjustments, CANCELLED wrote nothing. */
export const StockCountStatus = { OPEN: 'OPEN', POSTED: 'POSTED', CANCELLED: 'CANCELLED' } as const;
export type StockCountStatusValue = (typeof StockCountStatus)[keyof typeof StockCountStatus];

/**
 * ISSUE (M3a): a storekeeper's over-plan issue, held for a manager's approval. It names no
 * movement yet -- the issue is written on approval -- so its `movementId` is null.
 */
export const EditRequestKind = { VOID: 'VOID', CORRECT: 'CORRECT', ISSUE: 'ISSUE' } as const;
export type EditRequestKindValue = (typeof EditRequestKind)[keyof typeof EditRequestKind];

export const EditRequestStatus = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
} as const;
export type EditRequestStatusValue = (typeof EditRequestStatus)[keyof typeof EditRequestStatus];

export const ProjectListKind = { BLOCK: 'BLOCK', FLOOR: 'FLOOR', ELEMENT: 'ELEMENT' } as const;
export type ProjectListKindValue = (typeof ProjectListKind)[keyof typeof ProjectListKind];

/** Built-in issue fields a company may hide from the entry screen (D-036). Presentation only. */
export const HIDEABLE_ISSUE_FIELDS = ['block', 'floor', 'apartment', 'element', 'supervisor'] as const;
export type HideableIssueField = (typeof HIDEABLE_ISSUE_FIELDS)[number];

export const AssetCondition = {
  GOOD: 'GOOD',
  NEEDS_MAINTENANCE: 'NEEDS_MAINTENANCE',
  DAMAGED: 'DAMAGED',
  LOST: 'LOST',
} as const;
export type AssetConditionValue = (typeof AssetCondition)[keyof typeof AssetCondition];

export const AlertType = {
  MIN_QTY: 'MIN_QTY',
  EXPIRY_SOON: 'EXPIRY_SOON',
  EXPIRED: 'EXPIRED',
  PLAN_REACHED: 'PLAN_REACHED',
  PLAN_EXCEEDED: 'PLAN_EXCEEDED',
  TRANSFER_OVERDUE: 'TRANSFER_OVERDUE',
  TRANSFER_SHORT: 'TRANSFER_SHORT',
  PRICE_PENDING: 'PRICE_PENDING',
  EDIT_REQUESTS_PENDING: 'EDIT_REQUESTS_PENDING',
  /** Answers to the reader's own edit requests that they have not seen (D-219). */
  EDIT_REQUESTS_DECIDED: 'EDIT_REQUESTS_DECIDED',
} as const;
export type AlertTypeValue = (typeof AlertType)[keyof typeof AlertType];

/** The types that need acting on now (M21): red in the app, and the ones `GET /alerts` names one by one in `urgent` (D-223). */
export const URGENT_ALERT_TYPES: readonly AlertTypeValue[] = [
  AlertType.MIN_QTY, AlertType.EXPIRED, AlertType.PLAN_EXCEEDED, AlertType.TRANSFER_OVERDUE, AlertType.TRANSFER_SHORT,
];

/** Days a short-received transfer keeps raising TRANSFER_SHORT. */
export const TRANSFER_SHORT_ALERT_DAYS = 30;
/** Company default for how far ahead EXPIRY_SOON looks. */
export const DEFAULT_EXPIRY_ALERT_DAYS = 30;
/** Company default for how long a DISPATCHED transfer may sit before TRANSFER_OVERDUE. */
export const DEFAULT_TRANSFER_OVERDUE_DAYS = 3;
/** M8 R7: the company currency, a display label only (no conversion); billing stays KES. */
export const Currency = { KES: 'KES', EGP: 'EGP', TRY: 'TRY', USD: 'USD' } as const;
export type CurrencyValue = (typeof Currency)[keyof typeof Currency];
export const CURRENCIES: readonly CurrencyValue[] = [Currency.KES, Currency.EGP, Currency.TRY, Currency.USD];
export const DEFAULT_CURRENCY: CurrencyValue = Currency.KES;
/** Company timezone assigned until a company sets its own. */
export const DEFAULT_TIMEZONE = 'Africa/Nairobi';

/**
 * M15 (C18, D-123): the country a company zone implies at signup: KE for Africa/Nairobi, otherwise null (unknown; M-Pesa
 * stays offered). Deliberately narrow: only the zone M-Pesa is for is mapped, and the platform admin corrects the rest.
 */
export function countryForTimezone(timezone: string): string | null {
  return timezone === 'Africa/Nairobi' ? 'KE' : null;
}

/** The eight M3b reports (D-030..D-032) and the two asset reports (D-038). */
export const ReportId = {
  STOCK_ON_HAND: 'STOCK_ON_HAND',
  STOCK_VALUATION: 'STOCK_VALUATION',
  MOVERS: 'MOVERS',
  CONSUMPTION: 'CONSUMPTION',
  PLAN_VS_ACTUAL: 'PLAN_VS_ACTUAL',
  TRANSFERS: 'TRANSFERS',
  RETURNS: 'RETURNS',
  PURCHASES: 'PURCHASES',
  AUDIT_LOG: 'AUDIT_LOG',
  ASSETS: 'ASSETS',
  ASSET_ASSIGNMENTS: 'ASSET_ASSIGNMENTS',
} as const;
export type ReportIdValue = (typeof ReportId)[keyof typeof ReportId];

/** What a company-defined custom field attaches to (D-035). A MOVEMENT field applies to RECEIPT and ISSUE. */
export const CustomFieldEntity = {
  ITEM: 'ITEM',
  MOVEMENT: 'MOVEMENT',
} as const;
export type CustomFieldEntityValue = (typeof CustomFieldEntity)[keyof typeof CustomFieldEntity];

export const CustomFieldType = {
  TEXT: 'TEXT',
  NUMBER: 'NUMBER',
  DATE: 'DATE',
  SELECT: 'SELECT',
} as const;
export type CustomFieldTypeValue = (typeof CustomFieldType)[keyof typeof CustomFieldType];

/** What a bulk import creates (D-039..D-041). Every kind is create-only. */
export const ImportKind = {
  ITEMS: 'ITEMS',
  OPENING_BALANCES: 'OPENING_BALANCES',
  MOVEMENTS: 'MOVEMENTS',
  ASSETS: 'ASSETS',
  PLAN_LINES: 'PLAN_LINES',
} as const;
export type ImportKindValue = (typeof ImportKind)[keyof typeof ImportKind];

export const ImportStatus = {
  INVALID: 'INVALID',
  VALIDATED: 'VALIDATED',
  COMMITTED: 'COMMITTED',
  /** Undone (C23, C24): keeps its commit stamp and adds `reversedAt` / `reversedById`. */
  REVERSED: 'REVERSED',
} as const;
export type ImportStatusValue = (typeof ImportStatus)[keyof typeof ImportStatus];

/** The movement types a MOVEMENTS file may carry. Transfers are not importable (D-041). */
export const MovementImportType = {
  RECEIPT: 'RECEIPT',
  ISSUE: 'ISSUE',
  RETURN_FROM_SITE: 'RETURN_FROM_SITE',
  RETURN_TO_SUPPLIER: 'RETURN_TO_SUPPLIER',
  ADJUSTMENT_IN: 'ADJUSTMENT_IN',
  ADJUSTMENT_OUT: 'ADJUSTMENT_OUT',
} as const;
export type MovementImportTypeValue = (typeof MovementImportType)[keyof typeof MovementImportType];

/** Row and file level findings of an import (D-041, A1, A6). Severity is carried on the issue. */
export const ImportIssueCode = {
  REQUIRED: 'REQUIRED',
  INVALID_NUMBER: 'INVALID_NUMBER',
  INVALID_DATE: 'INVALID_DATE',
  AMBIGUOUS_DATE: 'AMBIGUOUS_DATE',
  DATE_IN_FUTURE: 'DATE_IN_FUTURE',
  INVALID_VALUE: 'INVALID_VALUE',
  TOO_LONG: 'TOO_LONG',
  FORMULA_NOT_ALLOWED: 'FORMULA_NOT_ALLOWED',
  UNKNOWN_ITEM: 'UNKNOWN_ITEM',
  ITEM_INACTIVE: 'ITEM_INACTIVE',
  DUPLICATE_IN_FILE: 'DUPLICATE_IN_FILE',
  ALREADY_EXISTS: 'ALREADY_EXISTS',
  TAG_NOT_IN_LIST: 'TAG_NOT_IN_LIST',
  CUSTOM_FIELD_INVALID: 'CUSTOM_FIELD_INVALID',
  NEGATIVE_BALANCE: 'NEGATIVE_BALANCE',
  DUPLICATE_NAME: 'DUPLICATE_NAME',
  NEW_CATEGORY: 'NEW_CATEGORY',
  /** A file with the same rows was already committed for this kind and project (row 0, ERROR). */
  ALREADY_IMPORTED: 'ALREADY_IMPORTED',
  /** The skipped example row was edited; its values are not imported (WARNING). */
  EXAMPLE_ROW_EDITED: 'EXAMPLE_ROW_EDITED',
  /** A header the template does not know; its column is ignored (row 0, WARNING). */
  UNKNOWN_COLUMN: 'UNKNOWN_COLUMN',
  /** A value in a column the row's movement type does not store; it is ignored (WARNING, `detail.type`). */
  NOT_FOR_TYPE: 'NOT_FOR_TYPE',
  /** The job's project was archived after the upload; found by the commit (row 0, ERROR). */
  PROJECT_ARCHIVED: 'PROJECT_ARCHIVED',
  /**
   * An Excel Date cell (`t:'d'`) whose day could be its month (day 12 or less, unlike the month): read
   * as stored, never changed (WARNING, `detail { asStored, ifSwapped }`; Ruling T8-b).
   */
  DATE_MAY_BE_SWAPPED: 'DATE_MAY_BE_SWAPPED',
} as const;
export type ImportIssueCodeValue = (typeof ImportIssueCode)[keyof typeof ImportIssueCode];
