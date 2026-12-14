import { useMemo, useRef } from 'react';
import type {
  ChangePasswordInput,
  MfaDisableInput,
  MfaDisableResult,
  MfaEnrollConfirmInput,
  MfaEnrollStartResult,
  MfaRecoveryCodesInput,
  MfaRecoveryCodesResult,
  MfaResetResult,
  ForgotPasswordInput,
  ResetPasswordInput,
  ResetPasswordResult,
  VerifyEmailInput,
  VerifyEmailResult,
  BillingPlan,
  BillingQuote,
  BillingQuoteQuery,
  BillingSummary,
  CheckoutInput,
  ExtraProjectsPurchaseInput,
  ExtraProjectsSetInput,
  ExtraSeatsPurchaseInput,
  Invoice,
  PayInvoiceInput,
  PayInvoiceResult,
  PaymentAttemptStatus,
  PlanChangeInput,
  UpgradeInput,
  DashboardResponse,
  AssetConditionValue,
  HideableIssueField,
  AssignAssetInput,
  CreateAssetInput,
  UpdateAssetInput,
  ReturnAssetInput,
  CreateCategoryInput,
  CreateFieldDefinitionInput,
  CustomFieldEntityValue,
  CurrencyValue,
  FieldDefinitionDto,
  ImportJobDto,
  ImportUndoBody,
  ImportJobListItem,
  ImportKindValue,
  UpdateFieldDefinitionInput,
  CreateItemInput,
  CreateProjectInput,
  UpdateProjectInput,
  CreateUserInput,
  ProjectListKindValue,
  ProjectStatusValue,
  TransferStatusValue,
  LocaleValue,
  ReportIdValue,
  ReportQuery,
  RoleValue,
  SetReceiptPriceInput,
  SyncBatch,
  SyncReference,
  SyncResponse,
  UpdateCompanyInput,
  UpdateItemInput,
  UpdateUserInput,
} from '@raseed/shared';
import { useAuth, type Session } from '../auth/AuthProvider';
import { REQUEST_TIMEOUT_MS, apiFetch, withTimeout, type DownloadedFile, type FetchOptions } from './client';

/** How a column's values are shown (D-030). The web formats; it never computes. */
export type ReportColumnKind = 'text' | 'qty' | 'money' | 'percent' | 'date' | 'datetime' | 'int';
export interface ReportColumn { key: string; label: string; kind: ReportColumnKind }
/** GET /reports/:id (D-030, written out from the API's report.types.ts). */
export interface ReportResult {
  id: ReportIdValue;
  title: string;
  filters: { from: string | null; to: string | null; projectId: string | null; projectName: string | null };
  generatedAt: string;
  locale: LocaleValue;
  columns: ReportColumn[];
  rows: Record<string, string | null>[];
  totals?: Record<string, string>;
  provisional: boolean;
  notes?: string[];
  sections?: { key: string; label: string }[];
}

/**
 * The one typed layer over the API. A component never calls `authedFetch` itself:
 * it calls a method here, so the request shape, the response type and the path of
 * every endpoint live in exactly one place.
 *
 * Conventions for adding an endpoint (Tasks 12 to 14 extend this file):
 *  - one method per endpoint, named for what it does, taking one typed argument
 *    (the shared zod schema's input type for a write) and returning the response type;
 *  - response types are written out here from what the API sends, not inferred;
 *  - methods throw `ApiError` untouched. Turning a code into text is the caller's
 *    job, through `useErrorText`;
 *  - no business logic: a method sends and receives, nothing more.
 */
export type Fetcher = <T>(path: string, init?: RequestInit, options?: FetchOptions) => Promise<T>;

const json = (method: 'POST' | 'PATCH' | 'PUT', body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

type QueryValue = string | number | boolean | null | undefined;

/**
 * Builds a query string ("?a=1&b=x", or "" when nothing is set) for a GET path.
 * null, undefined and '' are left out, so a cleared filter does not send `q=`.
 * Values are encoded; `false` and 0 are real values and are kept.
 */
export function qs(params: Record<string, QueryValue>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export interface Project {
  id: string;
  name: string;
  status: ProjectStatusValue;
  extraSeats: number;
  storekeeperCanEnterPrices: boolean;
  requireApprovalOverPlan: boolean;
  /** M15 (O8, D-128): the edit version a save sends back (409 STALE_WRITE when it is out of date). Absent from an older server. */
  version?: number;
  createdAt: string;
  updatedAt: string;
}

/** `max` is null on a plan with no project limit. */
export interface ProjectUsage {
  used: number;
  max: number | null;
  /** Projects bought beyond the plan's own limit (M8); `max` already includes them. */
  extraProjects?: number;
}

export interface ProjectList {
  projects: Project[];
  /** Present only for company-wide roles; the plan limit is not a STOREKEEPER's or ACCOUNTANT's business (section 4). */
  usage?: ProjectUsage;
}

/** One value of a project's block, floor or element list (D-025). */
export interface ProjectListEntry {
  id: string;
  value: string;
}
export type ProjectLists = Record<ProjectListKindValue, ProjectListEntry[]>;

/** Never carries a password hash, session version or device id: the API does not select them. */
export interface User {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: RoleValue;
  homeProjectId: string | null;
  locale: string;
  active: boolean;
  lastLoginAt: string | null;
  /** O6 (D-109): the last sign-in's device id, "Browser · OS" label and IP. Sent to MANAGEMENT only; absent otherwise. */
  lastLoginDeviceId?: string | null;
  lastLoginDevice?: string | null;
  lastLoginIp?: string | null;
  /** M14 (D-110): two-step sign-in is on. Sent to MANAGEMENT only (the reset is theirs); absent otherwise. */
  mfaEnrolled?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SeatUsage {
  used: number;
  total: number;
}

export interface UserList {
  users: User[];
  /**
   * For `?projectId`, else the caller's own home project, else null: a MANAGEMENT
   * user with no home project, before any project exists. Not an error.
   */
  seats: SeatUsage | null;
}

/** The only response that ever carries `temporaryPassword`; it is shown once and never sent again. */
export interface CreatedUser {
  user: User;
  temporaryPassword: string;
}

/** `reauthRequired` is the server's decision: the role or home project changed. */
export interface UserChange {
  user: User;
  reauthRequired: boolean;
}

/** Either name may be null: an item or category has at least one, not necessarily both. */
export interface Category {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
  /** M15 (O8, D-128): the edit version a save sends back (409 STALE_WRITE when it is out of date). Absent from an older server. */
  version?: number;
}

/** Quantities are decimal strings on the wire, never numbers. */
export interface Item {
  id: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  categoryId: string;
  unit: string;
  minQty: string | null;
  tracksExpiry: boolean;
  dimensions: string | null;
  pcsPerBox: number | null;
  m2PerBox: string | null;
  imageUrl: string | null;
  notes: string | null;
  customFields: Record<string, string | null> | null;
  active: boolean;
  /** M15 (O8, D-128): the edit version a save sends back (409 STALE_WRITE when it is out of date). Absent from an older server. */
  version?: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * One item as GET /catalog/items/:id returns it. `hasMovements` freezes the code (section 7.1). It is
 * optional here on purpose: a missing signal leaves the code field editable and the API's
 * ITEM_CODE_IMMUTABLE refuses, because the disabled field is a courtesy and the refusal is the guarantee.
 */
export interface ItemDetail extends Item {
  hasMovements?: boolean;
}

export interface ItemPage {
  items: Item[];
  /** Null on the last page. */
  nextCursor: string | null;
}

export interface ItemListParams {
  /** Matched against code, English name and Arabic name at once; the server escapes % and _. */
  q?: string;
  cursor?: string;
}

/** Wire shapes of the three movement writes: the instant is an ISO string here (the shared schema parses it to a Date). */
interface MovementBody {
  projectId: string;
  itemId: string;
  qty: string;
  occurredAt: string;
  /** D-044/D-046: the client command id of an online entry, reused if it has to be queued. Never in a queued payload. */
  clientCommandId?: string;
}
export type ReceiptBody = MovementBody & { unitPrice?: string; expiryDate?: string; customFields?: Record<string, string | null> };
/** The tags are left out when blank: the server treats "" as a real value (422 against a non-empty list). */
export type IssueBody = MovementBody & {
  block?: string; floor?: string; apartment?: string; element?: string; supervisor?: string;
  customFields?: Record<string, string | null>;
};
export type OpeningBalanceBody = MovementBody & { unitCost: string };
export type ReturnFromSiteBody = MovementBody & { returnReason: string; returnNote?: string; sourceMovementId?: string };
export type ReturnToSupplierBody = MovementBody & { returnReason: string; returnNote?: string };
export type AdjustmentBody = MovementBody & { direction: 'IN' | 'OUT'; reason: string; unitCost?: string };
/** Any entry body; it is also the `replacement` of a correction or edit request. */
export type EntryBody = ReceiptBody | IssueBody | OpeningBalanceBody | ReturnFromSiteBody | ReturnToSupplierBody | AdjustmentBody;

/** An issue a return from site may be charged against. Quantities are decimal strings. */
export interface ReturnableIssue {
  id: string;
  occurredAt: string;
  qty: string;
  returnedQty: string;
  returnableQty: string;
  block: string | null;
  element: string | null;
}

export interface CorrectionResult {
  void: Movement;
  replacement: Movement;
}

export interface EditRequestMovement {
  id: string;
  type: string;
  direction: 'IN' | 'OUT';
  projectId: string;
  itemId: string;
  qty: string;
  unitPrice: string | null;
  occurredAt: string;
  createdAt: string;
  voided: boolean;
  docNo: string | null;
  item: { id: string; code: string; nameEn: string | null; nameAr: string | null };
}

/**
 * One edit request as GET /edit-requests answers. `proposed` is the replacement body of a CORRECT (any shape the
 * movement's type takes), the issue body of an ISSUE (D-026), null for a VOID. `movement` is null on an ISSUE.
 */
export interface EditRequestView {
  id: string;
  kind: 'VOID' | 'CORRECT' | 'ISSUE';
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  reason: string;
  createdAt: string;
  proposed: Record<string, unknown> | null;
  requestedBy: { id: string; name: string };
  /** The request's own project: the only place an ISSUE request names it. */
  project: { id: string; name: string };
  decidedBy?: { id: string; name: string };
  decidedAt?: string;
  decisionNote?: string;
  movement: EditRequestMovement | null;
}

export interface EditRequestPage {
  items: EditRequestView[];
  nextCursor: string | null;
}

export type EditRequestBody =
  | { kind: 'VOID'; movementId: string; reason: string }
  | { kind: 'CORRECT'; movementId: string; reason: string; replacement: EntryBody }
  /** An over-plan issue held for a manager (D-026): `proposed` is the exact issue body the server refused. */
  | { kind: 'ISSUE'; reason: string; proposed: IssueBody };

/** One plan line as GET /plans answers (D-026). `plannedQty` is a decimal string. */
export interface PlanLine {
  id: string;
  projectId: string;
  itemId: string;
  block: string | null;
  element: string | null;
  plannedQty: string;
  item: { id: string; code: string; nameEn: string | null; nameAr: string | null; unit: string };
}

/** One row of plan vs actual. Every figure is the server's: the screen does no arithmetic on them. */
export interface PlanVsActualRow {
  planLineId: string;
  item: { id: string; code: string; nameEn: string | null; nameAr: string | null; unit: string };
  block: string | null;
  element: string | null;
  planned: string;
  issued: string;
  returned: string;
  actual: string;
  remaining: string;
  /** Percent to one decimal place, as a string. */
  pctUsed: string;
  overrun: boolean;
}

/** One line the over-plan refusal names (PLAN_APPROVAL_REQUIRED details). */
export interface OverPlanLine {
  planLineId: string;
  planned: string;
  actual: string;
  requested: string;
}

/** The movement as the API echoes it back. Only what a caller reads is typed. */
export interface Movement {
  id: string;
  type: string;
  projectId: string;
  itemId: string;
  qty: string;
  pricePending: boolean;
}

/** `provisional` is true while any receipt in scope still waits for a price (section 7.3). */
export interface StockBalance {
  qty: string;
  avgCost: string;
  value: string;
  provisional: boolean;
}

export interface CardRow {
  id: string;
  type: string;
  direction: 'IN' | 'OUT';
  projectId: string;
  qty: string;
  unitPrice: string | null;
  unitCost: string | null;
  totalValue: string | null;
  pricePending: boolean;
  occurredAt: string;
  /** A receipt's expiry day, YYYY-MM-DD; null when it has none. */
  expiryDate?: string | null;
  /** Reversed by a VOID (section 7.4): shown struck through, not hidden. */
  voided: boolean;
  /** An issue's tags; null when it carries none. */
  block?: string | null;
  floor?: string | null;
  apartment?: string | null;
  element?: string | null;
  supervisor?: string | null;
  /** The movement's custom field values by key, when the API sends them. */
  customFields?: Record<string, string | null> | null;
  /** False for a row the replay left out. `runningBalance` is null for exactly those rows. */
  inBalance: boolean;
  /** The running balance went below zero here. Reported, never an error (section 14). */
  negative: boolean;
  runningBalance: { qty: string; avgCost: string; value: string } | null;
  /** The server's verdict on what this reader may do to the row (actionsFor). The UI offers exactly these and decides nothing. */
  actions: CardRowActions;
  /** Why a voided row was voided. */
  voidReason: string | null;
  /** The movement that replaced this one in a correction. */
  replacedBy: string | null;
  /** Set when the row is one side of a transfer. */
  transferId: string | null;
  createdById: string;
}

export interface CardRowActions {
  void: boolean;
  correct: boolean;
  requestEdit: boolean;
}

export interface ItemCard {
  rows: CardRow[];
  /** Closing balance of the window, the same on every page. */
  balance: StockBalance;
  /** Carried into a date window; a windowed card that opens at zero is wrong. */
  openingBalance: { qty: string; avgCost: string; value: string };
  /** Non-zero means the valuation is provisional (section 7.3). */
  pricePendingCount: number;
  nextCursor: string | null;
}

export interface ItemCardParams {
  /** Absent asks for the consolidated view, which the API refuses to a STOREKEEPER or ACCOUNTANT. */
  projectId?: string;
  /** Company-zone days, YYYY-MM-DD, inclusive (D-024); the API turns them into instants. */
  from?: string;
  to?: string;
  cursor?: string;
}

/** The part of GET /me a screen reads. The back-dating limit lets a date input bound itself; the server's refusal stays the guarantee. */
export interface Me {
  company: { backdateLimitDays: number; /** Absent from an older server. */ currency?: CurrencyValue };
}

/** GET and PATCH /company: the name and the settings every day computation reads. */
export interface CompanySettings {
  name: string;
  timezone: string;
  /** Absent from an older server: read as KES. */
  currency?: CurrencyValue;
  backdateLimitDays: number;
  expiryAlertDays: number;
  transferOverdueDays: number;
  hiddenIssueFields: HideableIssueField[];
  /** M15 (O8, D-128): the edit version a save sends back (409 STALE_WRITE when it is out of date). Absent from an older server. */
  version?: number;
}

/** One active project with the item's own minimum there (null: the item's general minimum applies). */
export interface ItemProjectMin {
  projectId: string;
  projectName: string;
  minQty: string | null;
  /** M15 (O8, D-128): the override's edit version, 0 where there is none. Absent from an older server. */
  version?: number;
}

/** One asset as GET /assets answers (D-028). Quantities are whole numbers; price and value are decimal strings. Every figure is the server's. */
/** One derived alert (D-027). `type` is a string, not the enum: a newer server may send a type this build does not know. */
export interface AlertRow {
  type: string;
  projectId: string | null;
  projectName: string | null;
  itemId?: string;
  itemCode?: string;
  itemNameEn?: string | null;
  itemNameAr?: string | null;
  transferId?: string;
  movementId?: string;
  planLineId?: string;
  qty?: string;
  threshold?: string;
  /** A calendar day (YYYY-MM-DD) already in the company zone; shown as given. */
  date?: string;
  value?: string;
}
export interface AlertsResult {
  alerts: AlertRow[];
  counts: Record<string, number>;
}

export interface Asset {
  id: string;
  name: string;
  category: string | null;
  unitPrice: string;
  totalQty: number;
  outstandingQty: number;
  lostQty: number;
  /**
   * null for a STOREKEEPER or ACCOUNTANT (O4, D-107): their figures count only their home project's assignments, and
   * available and value need every project's, so the server does not send them. Never computed here.
   */
  availableQty: number | null;
  value: string | null;
  active: boolean;
}

export interface AssetAssignment {
  id: string;
  qty: number;
  projectId: string | null;
  projectName: string | null;
  personName: string | null;
  issuedAt: string;
  /** A date-only YYYY-MM-DD, shown as it is. */
  expectedReturn: string | null;
  returnedAt: string | null;
  condition: AssetConditionValue | null;
  /** The notes written when the units were issued. */
  notes: string | null;
  /** The notes written when they came back: kept apart from the issue's own. */
  returnNotes: string | null;
  issuedById: string;
  issuedByName: string;
  returnedById: string | null;
  returnedByName: string | null;
}

/** GET /assets/:id: the asset, its count per return condition, and its assignments newest first (a STOREKEEPER's or ACCOUNTANT's: their project's only, O4). */
export interface AssetDetail extends Asset {
  notes: string | null;
  serialNumbers: string[];
  byCondition: Record<AssetConditionValue, number>;
  assignments: AssetAssignment[];
}

export interface AuditRow {
  id: string;
  at: string;
  action: string;
  entity: string;
  entityId: string;
  actor: { id: string; name: string } | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  deviceId: string | null;
}

export interface AuditPage {
  rows: AuditRow[];
  nextCursor: string | null;
}

export interface AuditListParams {
  entity?: string;
  /** D-109: one action code, e.g. USER_LOGIN_FAILED. */
  action?: string;
  from?: string;
  to?: string;
  cursor?: string;
}

export interface TransferProjectRef { id: string; name: string }

/** One row of GET /transfers. `discrepancyValue` is the server's sum; the client only displays it. */
export interface TransferListItem {
  id: string;
  status: TransferStatusValue;
  from: TransferProjectRef;
  to: TransferProjectRef;
  occurredAt: string;
  receivedAt: string | null;
  lineCount: number;
  hasDiscrepancy: boolean;
  discrepancyValue: string;
}

export interface TransferPage {
  items: TransferListItem[];
  nextCursor: string | null;
}

export interface TransferListParams {
  direction?: 'incoming' | 'outgoing';
  status?: TransferStatusValue;
  projectId?: string;
  cursor?: string;
}

export interface TransferLineView {
  id: string;
  item: { id: string; code: string; nameEn: string | null; nameAr: string | null; unit: string };
  sentQty: string;
  receivedQty: string | null;
  unitCost: string | null;
  shortQty: string | null;
  shortValue: string | null;
}

/** GET /transfers/:id, and what dispatch, receive and cancel answer. `canReceive` and `canCancel` are the server's verdicts. */
export interface TransferView {
  id: string;
  status: TransferStatusValue;
  from: TransferProjectRef;
  to: TransferProjectRef;
  occurredAt: string;
  docNo: string | null;
  note: string | null;
  dispatchedBy: { id: string; name: string };
  receivedAt: string | null;
  receivedBy: { id: string; name: string } | null;
  cancelledAt: string | null;
  cancelledBy: { id: string; name: string } | null;
  cancelReason: string | null;
  createdAt: string;
  hasDiscrepancy: boolean;
  discrepancyValue: string;
  canReceive: boolean;
  canCancel: boolean;
  lines: TransferLineView[];
}

/** Wire shapes: instants are ISO strings (the shared schema parses them). */
export interface DispatchTransferBody {
  fromProjectId: string;
  toProjectId: string;
  occurredAt: string;
  docNo?: string;
  note?: string;
  lines: { itemId: string; qty: string }[];
  /** D-126: one uuid per submit, reused on a retry of the same submit; a replay answers the first transfer. */
  clientCommandId?: string;
}
export interface ReceiveTransferBody {
  occurredAt: string;
  lines: { lineId: string; receivedQty: string }[];
  /** D-044/D-046: the client command id of an online receipt, reused if it has to be queued. */
  clientCommandId?: string;
}

export function createApi(fetcher: Fetcher) {
  return {
    me: () => fetcher<Me>('/me'),
    /**
     * M8 Task 9/10: the signed-in user's own change. Answers like login (a new token for this device; the
     * refresh cookie is set by the same response); a wrong current password is 401 WRONG_CURRENT_PASSWORD.
     */
    changePassword: (input: ChangePasswordInput) => fetcher<Session>('/auth/change-password', json('POST', input)),
    /**
     * M14 (O1, D-110): the signed-in user's own two-step sign-in. Start issues a pending secret (a second start
     * replaces it); confirm turns it on and answers the 10 recovery codes once; new codes void the old ones.
     */
    mfaEnrollStart: () => fetcher<MfaEnrollStartResult>('/me/mfa/enroll/start', json('POST', {})),
    mfaEnrollConfirm: (input: MfaEnrollConfirmInput) => fetcher<MfaRecoveryCodesResult>('/me/mfa/enroll/confirm', json('POST', input)),
    mfaDisable: (input: MfaDisableInput) => fetcher<MfaDisableResult>('/me/mfa/disable', json('POST', input)),
    mfaRecoveryCodes: (input: MfaRecoveryCodesInput) => fetcher<MfaRecoveryCodesResult>('/me/mfa/recovery-codes', json('POST', input)),
    // M6 billing (D-050 to D-052, D-054). The server decides every rule; these only send and receive.
    billingPlans: () => fetcher<{ plans: BillingPlan[] }>('/billing/plans'),
    billingSummary: () => fetcher<BillingSummary>('/billing/summary'),
    billingQuote: (query: BillingQuoteQuery) => fetcher<BillingQuote>(`/billing/quote${qs(query)}`),
    billingInvoices: () => fetcher<{ invoices: Invoice[] }>('/billing/invoices'),
    billingInvoice: (id: string) => fetcher<Invoice>(`/billing/invoices/${id}`),
    billingCheckout: (input: CheckoutInput) => fetcher<Invoice>('/billing/checkout', json('POST', input)),
    billingUpgrade: (input: UpgradeInput) => fetcher<Invoice>('/billing/upgrade', json('POST', input)),
    billingBuyExtraSeats: (input: ExtraSeatsPurchaseInput) => fetcher<Invoice>('/billing/extra-seats', json('POST', input)),
    billingBuyExtraProjects: (qty: number) => fetcher<Invoice>('/billing/extra-projects', json('POST', { qty } satisfies ExtraProjectsPurchaseInput)),
    billingSetExtraProjects: (extraProjects: number) => fetcher<{ extraProjects: number }>('/billing/extra-projects', json('PUT', { extraProjects } satisfies ExtraProjectsSetInput)),
    billingChangePlan: (input: PlanChangeInput) => fetcher<BillingSummary>('/billing/plan', json('POST', input)),
    billingCancel: () => fetcher<BillingSummary>('/billing/cancel', json('POST', { confirm: true })),
    billingRequestExport: () => fetcher<BillingSummary>('/billing/export-request', json('POST', {})),
    billingPayInvoice: (id: string, input: PayInvoiceInput) => fetcher<PayInvoiceResult>(`/billing/invoices/${id}/pay`, json('POST', input)),
    /** M15 (C21, D-123): how the invoice's latest payment attempt stands; the pay panel polls it every 5th tick. */
    billingAttempt: (id: string) => fetcher<PaymentAttemptStatus>(`/billing/invoices/${id}/attempt`),
    /** The fake provider's checkout page (dev and test only; the API answers 404 otherwise). */
    billingFakeComplete: (ref: string) => fetcher<{ outcome: string }>('/billing/fake/complete', json('POST', { ref })),
    getCompany: () => fetcher<CompanySettings>('/company'),
    updateCompany: (input: UpdateCompanyInput) => fetcher<CompanySettings>('/company', json('PATCH', input)),
    /** Active and inactive definitions: a form shows the active ones, the settings screen lists all. */
    listCustomFields: (entity: CustomFieldEntityValue) => fetcher<FieldDefinitionDto[]>(`/custom-fields?entity=${entity}`),
    createCustomField: (input: CreateFieldDefinitionInput) => fetcher<FieldDefinitionDto>('/custom-fields', json('POST', input)),
    updateCustomField: (id: string, input: UpdateFieldDefinitionInput) =>
      fetcher<FieldDefinitionDto>(`/custom-fields/${id}`, json('PATCH', input)),
    listItemProjectMins: (itemId: string) => fetcher<ItemProjectMin[]>(`/items/${itemId}/project-settings`),
    setItemProjectMin: (itemId: string, input: { projectId: string; minQty: string | null; version?: number }) =>
      fetcher<{ projectId: string; itemId: string; minQty: string | null; version?: number }>(`/items/${itemId}/project-settings`, json('PUT', input)),
    listProjects: () => fetcher<ProjectList>('/projects'),
    getProjectLists: (projectId: string) => fetcher<ProjectLists>(`/projects/${projectId}/lists`),
    addProjectListEntry: (projectId: string, input: { kind: ProjectListKindValue; value: string }) =>
      fetcher<ProjectListEntry & { kind: ProjectListKindValue }>(`/projects/${projectId}/lists`, json('POST', input)),
    removeProjectListEntry: (projectId: string, id: string) =>
      fetcher<void>(`/projects/${projectId}/lists/${id}`, { method: 'DELETE' }),
    createProject: (input: CreateProjectInput) => fetcher<Project>('/projects', json('POST', input)),
    updateProject: (id: string, input: UpdateProjectInput) => fetcher<Project>(`/projects/${id}`, json('PATCH', input)),
    archiveProject: (id: string) => fetcher<Project>(`/projects/${id}/archive`, { method: 'POST' }),
    listUsers: (projectId?: string) => fetcher<UserList>(`/users${qs({ projectId })}`),
    createUser: (input: CreateUserInput) => fetcher<CreatedUser>('/users', json('POST', input)),
    updateUser: (id: string, input: UpdateUserInput) => fetcher<UserChange>(`/users/${id}`, json('PATCH', input)),
    // These two POST with no body and answer 201 (NestJS's POST default), with the same shape as an update.
    deactivateUser: (id: string) => fetcher<UserChange>(`/users/${id}/deactivate`, { method: 'POST' }),
    reactivateUser: (id: string) => fetcher<UserChange>(`/users/${id}/reactivate`, { method: 'POST' }),
    /** M8 Task 9 (R8): MANAGEMENT's reset of another user. The temporary password is answered once, never stored here. */
    resetUserPassword: (id: string) => fetcher<ResetPasswordResult>(`/users/${id}/reset-password`, { method: 'POST' }),
    /** M14 (O1, D-110): MANAGEMENT clears another user's lost authenticator; they are signed out everywhere. */
    resetUserMfa: (id: string) => fetcher<MfaResetResult>(`/users/${id}/mfa/reset`, { method: 'POST' }),
    listCategories: () => fetcher<Category[]>('/catalog/categories'),
    listItems: (params: ItemListParams = {}) => fetcher<ItemPage>(`/catalog/items${qs({ ...params })}`),
    getItem: (id: string) => fetcher<ItemDetail>(`/catalog/items/${id}`),
    createItem: (input: CreateItemInput) => fetcher<Item>('/catalog/items', json('POST', input)),
    /** A blank or null name clears it; an omitted field is left as it is. */
    updateItem: (id: string, input: UpdateItemInput) => fetcher<Item>(`/catalog/items/${id}`, json('PATCH', input)),
    createCategory: (input: CreateCategoryInput) => fetcher<Category>('/catalog/categories', json('POST', input)),
    // An entry POST carries `expectUserId` (the session user at submit, Ruling F-2): a session that became another
    // user's (a sign-in in another tab, adopted by a token refresh) refuses it with USER_CHANGED instead of sending it.
    createReceipt: (input: ReceiptBody, options?: FetchOptions) => fetcher<Movement>('/movements/receipt', json('POST', input), options),
    createIssue: (input: IssueBody, options?: FetchOptions) => fetcher<Movement>('/movements/issue', json('POST', input), options),
    createOpeningBalance: (input: OpeningBalanceBody, options?: FetchOptions) => fetcher<Movement>('/movements/opening-balance', json('POST', input), options),
    createReturnFromSite: (input: ReturnFromSiteBody, options?: FetchOptions) => fetcher<Movement>('/movements/return-from-site', json('POST', input), options),
    createReturnToSupplier: (input: ReturnToSupplierBody, options?: FetchOptions) => fetcher<Movement>('/movements/return-to-supplier', json('POST', input), options),
    createAdjustment: (input: AdjustmentBody, options?: FetchOptions) => fetcher<Movement>('/movements/adjustment', json('POST', input), options),
    returnableIssues: (projectId: string, itemId: string) =>
      fetcher<ReturnableIssue[]>(`/movements/returnable-issues${qs({ projectId, itemId })}`),
    /** Void plus replacement in one step. The API has no single-movement GET, so a caller prefills from the row it already holds. */
    correctMovement: (id: string, input: { reason: string; replacement: EntryBody }) =>
      fetcher<CorrectionResult>(`/movements/${id}/correct`, json('POST', input)),
    voidMovement: (id: string, input: { reason: string }) => fetcher<unknown>(`/movements/${id}/void`, json('POST', input)),
    listEditRequests: (params: { status?: string; cursor?: string; limit?: number } = {}) =>
      fetcher<EditRequestPage>(`/edit-requests${qs({ ...params })}`),
    editRequestPendingCount: () => fetcher<{ count: number }>('/edit-requests/pending-count'),
    approveEditRequest: (id: string, input: { note?: string }) => fetcher<EditRequestView>(`/edit-requests/${id}/approve`, json('POST', input)),
    rejectEditRequest: (id: string, input: { note?: string }) => fetcher<EditRequestView>(`/edit-requests/${id}/reject`, json('POST', input)),
    cancelEditRequest: (id: string) => fetcher<EditRequestView>(`/edit-requests/${id}/cancel`, { method: 'POST' }),
    getDashboard: () => fetcher<DashboardResponse>('/dashboard'),
    listAlerts: () => fetcher<AlertsResult>('/alerts'),
    listAssets: () => fetcher<Asset[]>('/assets'),
    getAsset: (id: string) => fetcher<AssetDetail>(`/assets/${id}`),
    createAsset: (input: CreateAssetInput) => fetcher<Asset>('/assets', json('POST', input)),
    updateAsset: (id: string, input: UpdateAssetInput) => fetcher<Asset>(`/assets/${id}`, json('PATCH', input)),
    assignAsset: (id: string, input: AssignAssetInput) => fetcher<AssetAssignment>(`/assets/${id}/assign`, json('POST', input)),
    returnAssignment: (id: string, input: ReturnAssetInput) =>
      fetcher<AssetAssignment>(`/assets/assignments/${id}/return`, json('POST', input)),
    planVsActual: (projectId: string) => fetcher<{ rows: PlanVsActualRow[] }>(`/plans/vs-actual${qs({ projectId })}`),
    createPlanLine: (input: { projectId: string; itemId: string; block?: string; element?: string; plannedQty: string }) =>
      fetcher<PlanLine>('/plans', json('POST', input)),
    updatePlanLine: (id: string, input: { plannedQty: string }) => fetcher<PlanLine>(`/plans/${id}`, json('PATCH', input)),
    deletePlanLine: (id: string) => fetcher<void>(`/plans/${id}`, { method: 'DELETE' }),
    createEditRequest: (input: EditRequestBody) => fetcher<{ id: string; status: string }>('/edit-requests', json('POST', input)),
    /**
     * The late price entry of section 7.3. The server replays the item's ledger from this receipt
     * forward, so the echoed movement is NOT the whole change: every later row's `unitCost` and
     * `totalValue`, the balance and `pricePendingCount` move too. A caller re-reads the card; it
     * never patches this response into rows it already holds (section 13).
     */
    setPrice: (id: string, input: SetReceiptPriceInput) => fetcher<Movement>(`/movements/${id}/price`, json('PATCH', input)),
    /** The cached balance behind the over-issue warning. Early warning only: the server decides (section 7.2). */
    stockBalance: (itemId: string, projectId: string) => fetcher<StockBalance>(`/stock/balance${qs({ itemId, projectId })}`),
    /** MANAGEMENT only (D-023). */
    listAuditLogs: (params: AuditListParams = {}) => fetcher<AuditPage>(`/audit-logs${qs({ ...params })}`),
    listTransfers: (params: TransferListParams = {}) => fetcher<TransferPage>(`/transfers${qs({ ...params })}`),
    /** The active projects a transfer from `fromProjectId` may go to: id and name only, and the only list a storekeeper can read. */
    transferDestinations: (fromProjectId: string) => fetcher<TransferProjectRef[]>(`/transfers/destinations${qs({ fromProjectId })}`),
    getTransfer: (id: string) => fetcher<TransferView>(`/transfers/${id}`),
    dispatchTransfer: (input: DispatchTransferBody) => fetcher<TransferView>('/transfers', json('POST', input)),
    receiveTransfer: (id: string, input: ReceiveTransferBody, options?: FetchOptions) =>
      fetcher<TransferView>(`/transfers/${id}/receive`, json('POST', input), options),
    cancelTransfer: (id: string, input: { reason: string }) => fetcher<TransferView>(`/transfers/${id}/cancel`, json('POST', input)),
    /** JSON `ReportResult` (D-030). Period reports need `from`/`to` company days. */
    getReport: (id: ReportIdValue, params: ReportQuery = {}) => fetcher<ReportResult>(`/reports/${id}${qs({ ...params })}`),
    /** The same report as a file; the server names it (Content-Disposition). */
    downloadReport: (id: ReportIdValue, format: 'pdf' | 'xlsx', params: ReportQuery = {}) =>
      fetcher<DownloadedFile>(`/reports/${id}.${format}${qs({ ...params })}`),
    /** The item card as a PDF with the card's filters (D-033). No cursor: the PDF is the window. */
    downloadItemCardPdf: (itemId: string, params: Omit<ItemCardParams, 'cursor'> = {}) =>
      fetcher<DownloadedFile>(`/items/${itemId}/card.pdf${qs({ ...params })}`),
    itemCard: (itemId: string, params: ItemCardParams = {}) => fetcher<ItemCard>(`/items/${itemId}/card${qs({ ...params })}`),
    /** STORES_MANAGER only (D-039). The template in the caller's language, with the company's custom field columns. */
    downloadImportTemplate: (kind: ImportKindValue) => fetcher<DownloadedFile>(`/imports/templates/${kind}.xlsx`),
    /** multipart/form-data: `kind`, `projectId?` and the file part `file`. The job comes back with its issues. */
    uploadImport: (form: FormData) => fetcher<ImportJobDto>('/imports', { method: 'POST', body: form }),
    /** The newest jobs, with issue counts and no issues. */
    listImports: () => fetcher<ImportJobListItem[]>('/imports'),
    getImport: (id: string) => fetcher<ImportJobDto>(`/imports/${id}`),
    /**
     * 200 with the job: COMMITTED, or INVALID / VALIDATED with refreshed issues when the data changed
     * since the upload (D-042, D-043). `acceptNegative` acknowledges the NEGATIVE_BALANCE warnings shown.
     */
    commitImport: (id: string, acceptNegative: boolean, negativeKey: string | null) =>
      fetcher<ImportJobDto>(
        `/imports/${id}/commit`,
        // Ruling T6-c: an acknowledgement carries the displayed job's negativeKey, the set it covers.
        json('POST', acceptNegative && negativeKey ? { acceptNegative: true, negativeKey } : { acceptNegative: false }),
      ),
    /** O1 (D-121): undo a COMMITTED job within 7 days; `deactivateItems` is the ITEMS fallback IMPORT_UNDO_UNSAFE offers. */
    undoImport: (id: string, body: ImportUndoBody) => fetcher<ImportJobDto>(`/imports/${id}/undo`, json('POST', body)),
    /** The job's rows with an Issues column; fixed, it uploads again. */
    downloadImportIssues: (id: string) => fetcher<DownloadedFile>(`/imports/${id}/issues.xlsx`),
    /** D-044: at most SYNC_BATCH_MAX queued commands; one result per command the server got to, in order. */
    syncCommands: (batch: SyncBatch, options?: FetchOptions) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<SyncResponse>('/sync/commands', { ...json('POST', batch), signal }, options)),
    /** D-045: the offline reference snapshot for the caller's scope. */
    syncReference: (options?: FetchOptions) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<SyncReference>('/sync/reference', { signal }, options)),
  };
}

export type Api = ReturnType<typeof createApi>;

/**
 * The API bound to the signed-in session. The returned object keeps the same
 * identity for the life of the component, so it is safe in an effect's
 * dependency list: `authedFetch` itself changes whenever the access token is
 * refreshed, and depending on it would refetch on every refresh.
 */
export function useApi(): Api {
  const { authedFetch } = useAuth();
  const latest = useRef<Fetcher>(authedFetch);
  latest.current = authedFetch;
  // Options are passed only when given, so a call without them looks exactly as it always did.
  return useMemo(() => createApi((path, init, options) => (options ? latest.current(path, init, options) : latest.current(path, init))), []);
}

/** M8 Task 12: the two public password-reset calls. No session exists, so they bypass authedFetch. Always 202 / 204. */
export const publicApi = {
  forgotPassword: (input: ForgotPasswordInput) => apiFetch<unknown>('/auth/forgot-password', { method: 'POST', body: JSON.stringify(input) }),
  resetPassword: (input: ResetPasswordInput) => apiFetch<void>('/auth/reset-password', { method: 'POST', body: JSON.stringify(input) }),
  /** M11 Task 5: redeems an emailed verification link. Public, and issues no session. */
  verifyEmail: (input: VerifyEmailInput) => apiFetch<VerifyEmailResult>('/auth/verify-email', { method: 'POST', body: JSON.stringify(input) }),
};
