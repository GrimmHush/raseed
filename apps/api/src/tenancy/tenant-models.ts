/**
 * Every tenant-scoped Prisma model, mapped to the column that holds its
 * company. `Company` keys on its own `id`; everything else on `companyId`.
 *
 * A model absent from this map is treated as platform-global and passes
 * through unscoped -- so adding a tenant table WITHOUT adding it here is a
 * data-leak bug. The guard test in tenant.extension.test.ts fails when a
 * Prisma model with a companyId field is missing from this map.
 */
export const TENANT_MODELS: Record<string, 'id' | 'companyId'> = {
  Company: 'id',
  Subscription: 'companyId',
  Project: 'companyId',
  User: 'companyId',
  AuditLog: 'companyId',
  Category: 'companyId',
  Item: 'companyId',
  Movement: 'companyId',
  ItemBalance: 'companyId',
  Transfer: 'companyId',
  TransferLine: 'companyId',
  EditRequest: 'companyId',
  ProjectListEntry: 'companyId',
  PlanLine: 'companyId',
  ProjectItemSetting: 'companyId',
  Asset: 'companyId',
  AssetAssignment: 'companyId',
  FieldDefinition: 'companyId',
  ImportJob: 'companyId',
  SyncCommand: 'companyId',
  Invoice: 'companyId',
  Payment: 'companyId',
  PaymentAttempt: 'companyId',
  PasswordResetToken: 'companyId',
  EmailVerificationToken: 'companyId',
  // M14 (D-110): a tenant user's authenticator (encrypted secret, recovery-code hashes).
  UserMfa: 'companyId',
  // M15 (D-117): the billing email sent-log.
  BillingNotice: 'companyId',
  // M15 (C14, C21, D-123): how a payment attempt failed before any payment (insert-only).
  PaymentAttemptOutcome: 'companyId',
  // M17c (T1, T3, T6, C4 to C6): terms acceptances, the managers' banner state and the terms-change email sends.
  TermsAcceptance: 'companyId',
  TermsBannerState: 'companyId',
  TermsEmailSend: 'companyId',
  // M17c (P5, P9, C8): refunds, each tied to the payment it refunds (insert-only).
  PaymentRefund: 'companyId',
  // M18 (T7, M18-c, D-170): the metrics-rollup job's count-only weekly rows and milestone dates.
  CompanyActivityWeek: 'companyId',
  CompanyMilestone: 'companyId',
  // M24 (D-195): the replay's state every LEDGER_CHECKPOINT_EVERY contributing rows of a ledger (derived data).
  LedgerCheckpoint: 'companyId',
  // M31 (D-201): what Paddle says about a company: subscriptions, checkouts and payments, refunds.
  ProviderSubscription: 'companyId',
  ProviderTransactionRecord: 'companyId',
  ProviderAdjustment: 'companyId',
  // M38 (D-243): stock counts and their lines.
  StockCount: 'companyId',
  StockCountLine: 'companyId',
};

/** Models deliberately NOT tenant-scoped. Kept explicit so the guard test can tell "global" from "forgotten". */
export const GLOBAL_MODELS: readonly string[] = ['Plan', 'PlanPrice', 'PaymentEvent', 'PlatformAdmin', 'RateLimitBucket', 'PlatformAuditLog', 'TermsVersion'];

/**
 * Global models that nonetheless carry a `companyId` field, which the guard test would otherwise read as a forgotten
 * tenant table. PlatformAuditLog (M10 Task 5): the company a platform action concerned, with no foreign key and no
 * RLS; the platform realm's trail spans every company and is read only through PlatformDirectoryService.
 */
export const GLOBAL_MODELS_WITH_COMPANY_ID: readonly string[] = ['PlatformAuditLog'];
