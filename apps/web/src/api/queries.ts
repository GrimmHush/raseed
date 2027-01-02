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
  CancelInput,
  CheckoutInput,
  ExtraProjectsPurchaseInput,
  ExtraProjectsSetInput,
  ExtraSeatsPurchaseInput, ExtraSeatsSetInput,
  Invoice,
  PaddleChangeInput,
  PaddlePreview,
  PayInvoiceInput,
  PayInvoiceResult,
  PaymentAttemptStatus,
  PlanChangeInput,
  UpgradeInput,
  DashboardQuery,
  DashboardResponse,
  AssetConditionValue,
  HideableIssueField,
  AssignAssetInput,
  UpdateAssetInput,
  ReturnAssetInput,
  CreateFieldDefinitionInput,
  CustomFieldEntityValue,
  CurrencyValue,
  FieldDefinitionDto,
  ImportJobDto,
  ImportUndoBody,
  ImportJobListItem,
  ImportJobPage,
  ImportKindValue,
  UpdateFieldDefinitionInput,
  UpdateProjectInput,
  ProjectListKindValue,
  TransferStatusValue,
  LocaleValue,
  ReportIdValue,
  ReportQuery,
  SetReceiptPriceInput,
  SyncBatch,
  SyncReference,
  SyncResponse,
  UpdateCompanyInput,
  UpdateItemInput,
  UpdateUserInput,
  AssetPage,
  AssetResponse,
  CardRowResponse,
  CreatedUserResponse,
  InvoicePage,
  ItemCardResponse,
  ItemDetailResponse,
  ItemPageResponse,
  ItemSummaryResponse,
  MovementListResponse,
  MovementListRow,
  MovementTypeValue,
  ItemResponse,
  ProjectListResponse,
  ProjectResponse,
  StockBalanceLookupResponse,
  TransferViewResponse,
  GlobalSearchResponse,
  UserChangeResponse,
  UserListResponse,
  UserResponse,
  createAssetSchema,
  createCategorySchema,
  createItemSchema,
  createProjectSchema,
  createUserSchema,
  startStockCountSchema,
  AddStockCountItemInput,
  PostStockCountInput,
  SaveStockCountLinesInput,
  StockCountLine,
  StockCountLinesSaved,
  StockCountPage,
  StockCountReview,
  StockCountView,
  SchemaInput,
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
 *  - a response the shared package has a strict schema for (M15 Task 13, D-129) is typed as `z.infer` of it
 *    (`ItemResponse` and the like); the rest are still written out here from what the API sends;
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

/** M15 Task 13 (D-129): the shared strict schema's type. `version` (O8, D-128) is the edit version a save sends back. */
export type Project = ProjectResponse;

/** `usage` is present only for company-wide roles; the plan limit is not a STOREKEEPER's or ACCOUNTANT's business (section 4). */
export type ProjectList = ProjectListResponse;

/** One value of a project's block, floor or element list (D-025). */
export interface ProjectListEntry {
  id: string;
  value: string;
}
export type ProjectLists = Record<ProjectListKindValue, ProjectListEntry[]>;

/**
 * Never carries a password hash, session version or device id: the API does not select them. The last sign-in's
 * device, label and IP (O6, D-109) and `mfaEnrolled` (D-110) are sent to MANAGEMENT only; absent otherwise.
 */
export type User = UserResponse;

/** `seats` is for `?projectId`, else the caller's own home project, else null: not an error. */
export type UserList = UserListResponse;

/** The only response that ever carries `temporaryPassword`; it is shown once and never sent again. */
export type CreatedUser = CreatedUserResponse;

/** `reauthRequired` is the server's decision: the role, home project or (M17) email changed, so the user is signed out. */
export type UserChange = UserChangeResponse;

/** Either name may be null: an item or category has at least one, not necessarily both. */
export interface Category {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
  /** M15 (O8, D-128): the edit version a save sends back (409 STALE_WRITE when it is out of date). Absent from an older server. */
  version?: number;
}

/** Quantities are decimal strings on the wire, never numbers. `version` (O8, D-128) is the edit version a save sends back. */
export type Item = ItemResponse;

/** An item as the list and the pickers hold it (M29, D-210): the full `Item` and an item from the offline cache both fit. */
export type ItemSummary = ItemSummaryResponse;

/**
 * One item as GET /catalog/items/:id returns it (the shared `itemDetailSchema`). `hasMovements` freezes the code
 * (section 7.1). The disabled field is a courtesy; the API's ITEM_CODE_IMMUTABLE refusal is the guarantee.
 */
export type ItemDetail = ItemDetailResponse;

export type ItemPage = ItemPageResponse;

export interface ItemListParams {
  /** Matched against code, English name and Arabic name at once; the server escapes % and _. */
  q?: string;
  categoryId?: string;
  active?: boolean;
  /** D-237: only items the low-stock alerts name, in the projects the reader reaches. */
  belowMin?: boolean;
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
export type ReceiptBody = MovementBody & { unitPrice?: string; supplier?: string; docNo?: string; expiryDate?: string; customFields?: Record<string, string | null> };
/** The tags are left out when blank: the server treats "" as a real value (422 against a non-empty list). */
export type IssueBody = MovementBody & {
  block?: string; floor?: string; apartment?: string; element?: string; supervisor?: string;
  customFields?: Record<string, string | null>;
};
/** D-240: several items on one receipt or issue; what is not on a line is shared by them all. */
export type ReceiptLinesBody = Omit<ReceiptBody, 'itemId' | 'qty' | 'unitPrice' | 'expiryDate'> & { lines: Pick<ReceiptBody, 'itemId' | 'qty' | 'unitPrice' | 'expiryDate'>[] };
export type IssueLinesBody = Omit<IssueBody, 'itemId' | 'qty'> & { lines: Pick<IssueBody, 'itemId' | 'qty'>[] };
export type OpeningBalanceBody = MovementBody & { unitCost: string };
export type ReturnFromSiteBody = MovementBody & { returnReason: string; returnNote?: string; sourceMovementId?: string };
export type ReturnToSupplierBody = MovementBody & { returnReason: string; returnNote?: string; supplier?: string; docNo?: string };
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
  qty: string;
  unitPrice: string | null;
  occurredAt: string;
  supplier?: string | null;
  docNo?: string | null;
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
  decisionNote?: string;
  /** Decided, and this requester has not seen the answer. Absent from an older server. */
  decisionNew?: boolean;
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

/** GET /stock/balance: the cached balance behind the over-issue warning, plus the quantity in transit (section 7.5). */
export type StockBalanceLookup = StockBalanceLookupResponse;

/** One item card row. `actions` is the server's verdict on what this reader may do (actionsFor); the UI decides nothing. */
export type CardRow = CardRowResponse;

/** `balance` is the window's closing balance, the same on every page; a non-zero `pricePendingCount` makes it provisional. */
export type ItemCard = ItemCardResponse;

export interface ItemCardParams {
  /** Absent asks for the consolidated view, which the API refuses to a STOREKEEPER or ACCOUNTANT. */
  projectId?: string;
  /** Company-zone days, YYYY-MM-DD, inclusive (D-024); the API turns them into instants. */
  from?: string;
  to?: string;
  /** Newest first when `desc` (D-222). */
  order?: 'asc' | 'desc';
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
  /** M37 (D-235): new items are given a code. Absent from an older server: read as off. */
  autoItemCodes?: boolean;
  /** M15 (O8, D-128): the edit version a save sends back (409 STALE_WRITE when it is out of date). Absent from an older server. */
  version?: number;
  /** The first movement fixes the currency. Absent from an older server: the save says so instead. */
  currencyLocked?: boolean;
}

/** One active project with the item's own minimum there (null: the item's general minimum applies). */
export interface ItemProjectMin {
  projectId: string;
  projectName: string;
  minQty: string | null;
  /** M15 (O8, D-128): the override's edit version, 0 where there is none. Absent from an older server. */
  version?: number;
}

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
  /** One id per urgent alert (D-223); absent from an older server. */
  urgent?: string[];
}

/** One asset as GET /assets lists it. `availableQty` and `value` are null for a STOREKEEPER or ACCOUNTANT (O4, D-107); never computed here. */
export type Asset = AssetResponse;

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

export type { MovementListRow };

/** `GET /movements` (M38, D-241). Without a project, a STOREKEEPER or ACCOUNTANT gets their own. */
export interface MovementListParams {
  projectId?: string;
  itemId?: string;
  type?: MovementTypeValue;
  /** Company-zone days, YYYY-MM-DD, inclusive (D-024). */
  from?: string;
  to?: string;
  cursor?: string;
}

export interface TransferListParams {
  direction?: 'incoming' | 'outgoing';
  status?: TransferStatusValue;
  projectId?: string;
  cursor?: string;
}

export type TransferLineView = TransferView['lines'][number];

/** GET /transfers/:id, and what dispatch, receive, receive-rest and cancel answer. `canReceive`, `canReceiveRest` and `canCancel` are the server's verdicts. */
export type TransferView = TransferViewResponse;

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

/** D-239: what has arrived since of a short transfer. */
export interface ReceiveRestBody {
  occurredAt: string;
  lines: { lineId: string; qty: string }[];
  clientCommandId?: string;
}

/** M15 Task 13 (C12, D-129): an opt-in page. Sending either key asks for `{ <list>, nextCursor }`. */
export interface PageParams {
  limit: number;
  cursor?: string;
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
    /** M15 Task 13 (C12, D-129): one keyset page, newest first; `nextCursor` is null on the last. */
    billingInvoicePage: (params: PageParams) => fetcher<InvoicePage>(`/billing/invoices${qs({ ...params })}`),
    billingInvoice: (id: string) => fetcher<Invoice>(`/billing/invoices/${id}`),
    /** C20 (D-131): the invoice as a PDF in the reader's language. Open to a read-only company (P-b). */
    downloadInvoicePdf: (id: string) => fetcher<DownloadedFile>(`/billing/invoices/${id}.pdf`),
    billingCheckout: (input: CheckoutInput) => fetcher<Invoice>('/billing/checkout', json('POST', input)),
    billingUpgrade: (input: UpgradeInput) => fetcher<Invoice>('/billing/upgrade', json('POST', input)),
    billingBuyExtraSeats: (input: ExtraSeatsPurchaseInput) => fetcher<Invoice>('/billing/extra-seats', json('POST', input)),
    billingBuyExtraProjects: (qty: number) => fetcher<Invoice>('/billing/extra-projects', json('POST', { qty } satisfies ExtraProjectsPurchaseInput)),
    billingSetExtraProjects: (extraProjects: number) => fetcher<{ extraProjects: number }>('/billing/extra-projects', json('PUT', { extraProjects } satisfies ExtraProjectsSetInput)),
    billingSetExtraSeats: (input: ExtraSeatsSetInput) => fetcher<ExtraSeatsSetInput>('/billing/extra-seats', json('PUT', input)),
    billingChangePlan: (input: PlanChangeInput) => fetcher<BillingSummary>('/billing/plan', json('POST', input)),
    /** M18 (O7, D-168): the optional reason code and note ride along with the confirmation. */
    billingCancel: (why: Omit<CancelInput, 'confirm'> = {}) => fetcher<BillingSummary>('/billing/cancel', json('POST', { confirm: true, ...why } satisfies CancelInput)),
    /** M17-e: undo a scheduled cancel while it has not taken effect. */
    billingUndoCancel: () => fetcher<BillingSummary>('/billing/cancel/undo', json('POST', {})),
    billingRequestExport: () => fetcher<BillingSummary>('/billing/export-request', json('POST', {})),
    billingPayInvoice: (id: string, input: PayInvoiceInput) => fetcher<PayInvoiceResult>(`/billing/invoices/${id}/pay`, json('POST', input)),
    /** M15 (C21, D-123): how the invoice's latest payment attempt stands; the pay panel polls it every 5th tick. */
    billingAttempt: (id: string) => fetcher<PaymentAttemptStatus>(`/billing/invoices/${id}/attempt`),
    // M31 (D-203): the card subscription at Paddle. Each `url` is a page to open: a checkout, a card change, an invoice PDF.
    paddleCheckout: (input: CheckoutInput) => fetcher<{ url: string }>('/billing/paddle/checkout', json('POST', input)),
    paddlePreviewChange: (input: PaddleChangeInput) => fetcher<PaddlePreview>('/billing/paddle/change/preview', json('POST', input)),
    /** Charges the card now. The caller reads the summary again for the result. */
    paddleChange: (input: PaddleChangeInput) => fetcher<{ changed: true }>('/billing/paddle/change', json('POST', input)),
    paddleCardPage: () => fetcher<{ url: string }>('/billing/paddle/card', json('POST', {})),
    /** A short-lived link: asked for on the click, never kept. */
    paddleInvoice: (paymentId: string) => fetcher<{ url: string }>(`/billing/paddle/payments/${paymentId}/invoice`, json('POST', {})),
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
    createProject: (input: SchemaInput<typeof createProjectSchema>) => fetcher<Project>('/projects', json('POST', input)),
    updateProject: (id: string, input: UpdateProjectInput) => fetcher<Project>(`/projects/${id}`, json('PATCH', input)),
    archiveProject: (id: string) => fetcher<Project>(`/projects/${id}/archive`, { method: 'POST' }),
    restoreProject: (id: string) => fetcher<Project>(`/projects/${id}/restore`, { method: 'POST' }),
    listUsers: (projectId?: string) => fetcher<UserList>(`/users${qs({ projectId })}`),
    createUser: (input: SchemaInput<typeof createUserSchema>) => fetcher<CreatedUser>('/users', json('POST', input)),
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
    createItem: (input: SchemaInput<typeof createItemSchema>) => fetcher<Item>('/catalog/items', json('POST', input)),
    /** A blank or null name clears it; an omitted field is left as it is. */
    updateItem: (id: string, input: UpdateItemInput) => fetcher<Item>(`/catalog/items/${id}`, json('PATCH', input)),
    createCategory: (input: SchemaInput<typeof createCategorySchema>) => fetcher<Category>('/catalog/categories', json('POST', input)),
    // An entry POST carries `expectUserId` (the session user at submit, Ruling F-2): a session that became another
    // user's (a sign-in in another tab, adopted by a token refresh) refuses it with USER_CHANGED instead of sending it.
    createReceipt: (input: ReceiptBody, options?: FetchOptions) => fetcher<Movement>('/movements/receipt', json('POST', input), options),
    createIssue: (input: IssueBody, options?: FetchOptions) => fetcher<Movement>('/movements/issue', json('POST', input), options),
    createReceiptLines: (input: ReceiptLinesBody, options?: FetchOptions) => fetcher<{ id: string; movements: Movement[] }>('/movements/receipts', json('POST', input), options),
    createIssueLines: (input: IssueLinesBody, options?: FetchOptions) => fetcher<{ id: string; movements: Movement[] }>('/movements/issues', json('POST', input), options),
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
    markEditRequestsSeen: (ids: string[]) => fetcher<void>('/edit-requests/seen', json('POST', { ids })),
    cancelEditRequest: (id: string) => fetcher<EditRequestView>(`/edit-requests/${id}/cancel`, { method: 'POST' }),
    getDashboard: (params: DashboardQuery = {}) => fetcher<DashboardResponse>(`/dashboard${qs({ ...params })}`),
    listAlerts: () => fetcher<AlertsResult>('/alerts'),
    /** The counts alone (M29, D-210): `alerts` is empty. */
    alertCounts: () => fetcher<AlertsResult>('/alerts?only=counts'),
    /** M15 Task 13 (C12, D-129): one keyset page, newest first; `nextCursor` is null on the last. */
    listAssetPage: (params: PageParams) => fetcher<AssetPage>(`/assets${qs({ ...params })}`),
    getAsset: (id: string) => fetcher<AssetDetail>(`/assets/${id}`),
    // Given up after a while: their dialogs stay shut off until there is an answer.
    createAsset: (input: SchemaInput<typeof createAssetSchema>) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<Asset>('/assets', { ...json('POST', input), signal })),
    updateAsset: (id: string, input: UpdateAssetInput) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<Asset>(`/assets/${id}`, { ...json('PATCH', input), signal })),
    assignAsset: (id: string, input: AssignAssetInput) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<AssetAssignment>(`/assets/${id}/assign`, { ...json('POST', input), signal })),
    returnAssignment: (id: string, input: ReturnAssetInput) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<AssetAssignment>(`/assets/assignments/${id}/return`, { ...json('POST', input), signal })),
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
    stockBalance: (itemId: string, projectId: string) => fetcher<StockBalanceLookup>(`/stock/balance${qs({ itemId, projectId })}`),
    /** MANAGEMENT only (D-023). */
    listAuditLogs: (params: AuditListParams = {}) => fetcher<AuditPage>(`/audit-logs${qs({ ...params })}`),
    listTransfers: (params: TransferListParams = {}) => fetcher<TransferPage>(`/transfers${qs({ ...params })}`),
    listMovements: (params: MovementListParams = {}) => fetcher<MovementListResponse>(`/movements${qs({ ...params })}`),
    /** The active projects a transfer from `fromProjectId` may go to: id and name only, and the only list a storekeeper can read. */
    transferDestinations: (fromProjectId: string) => fetcher<TransferProjectRef[]>(`/transfers/destinations${qs({ fromProjectId })}`),
    getTransfer: (id: string) => fetcher<TransferView>(`/transfers/${id}`),
    /** M23-b: management and stores manager only. Up to five items, transfers and movements matching `q` (2 to 100 characters). */
    search: (q: string) => fetcher<GlobalSearchResponse>(`/search${qs({ q })}`),
    dispatchTransfer: (input: DispatchTransferBody) => fetcher<TransferView>('/transfers', json('POST', input)),
    receiveTransfer: (id: string, input: ReceiveTransferBody, options?: FetchOptions) =>
      fetcher<TransferView>(`/transfers/${id}/receive`, json('POST', input), options),
    receiveRest: (id: string, input: ReceiveRestBody, options?: FetchOptions) =>
      fetcher<TransferView>(`/transfers/${id}/receive-rest`, json('POST', input), options),
    cancelTransfer: (id: string, input: { reason: string }) => fetcher<TransferView>(`/transfers/${id}/cancel`, json('POST', input)),
    /** Stock counts (D-243). Starting, the review, posting and cancelling are the stores manager's. */
    listStockCounts: (params: { cursor?: string } = {}) => fetcher<StockCountPage>(`/stock-counts${qs({ ...params })}`),
    startStockCount: (input: SchemaInput<typeof startStockCountSchema>) => fetcher<StockCountView>('/stock-counts', json('POST', input)),
    getStockCount: (id: string) => fetcher<StockCountView>(`/stock-counts/${id}`),
    addStockCountItem: (id: string, input: AddStockCountItemInput) => fetcher<StockCountLine>(`/stock-counts/${id}/items`, json('POST', input)),
    /** Given up after a while: the sheet's saves go one after another, and one that hangs would hold the rest back unseen. */
    saveStockCountLines: (id: string, input: SaveStockCountLinesInput, options?: FetchOptions) =>
      withTimeout(REQUEST_TIMEOUT_MS, (signal) => fetcher<StockCountLinesSaved>(`/stock-counts/${id}/lines`, { ...json('PATCH', input), signal }, options)),
    stockCountReview: (id: string) => fetcher<StockCountReview>(`/stock-counts/${id}/review`),
    postStockCount: (id: string, input: PostStockCountInput) => fetcher<StockCountView>(`/stock-counts/${id}/post`, json('POST', input)),
    cancelStockCount: (id: string) => fetcher<StockCountView>(`/stock-counts/${id}/cancel`, json('POST', {})),
    downloadStockCountSheet: (id: string, format: 'pdf' | 'xlsx') => fetcher<DownloadedFile>(`/stock-counts/${id}/sheet.${format}`),
    /** JSON `ReportResult` (D-030). Period reports need `from`/`to` company days. */
    getReport: (id: ReportIdValue, params: ReportQuery = {}) => fetcher<ReportResult>(`/reports/${id}${qs({ ...params })}`),
    /** Each item's quantity on hand, and nothing else (M29, D-210). A role scoped to one project must name it (D-031). */
    stockQuantities: (projectId?: string) => fetcher<ReportResult>(`/reports/STOCK_ON_HAND${qs({ only: 'quantities', projectId })}`),
    /** The same report as a file; the server names it (Content-Disposition). */
    downloadReport: (id: ReportIdValue, format: 'pdf' | 'xlsx', params: ReportQuery = {}) =>
      fetcher<DownloadedFile>(`/reports/${id}.${format}${qs({ ...params })}`),
    /** The note of a receipt, an issue or a transfer, to be signed (D-244). */
    downloadNote: (of: 'movements' | 'transfers', id: string) => fetcher<DownloadedFile>(`/${of}/${id}/note.pdf`),
    /** The item card as a PDF with the card's filters (D-033). No cursor: the PDF is the window. */
    downloadItemCardPdf: (itemId: string, params: Omit<ItemCardParams, 'cursor' | 'order'> = {}) =>
      fetcher<DownloadedFile>(`/items/${itemId}/card.pdf${qs({ ...params })}`),
    /** C28 (D-131): the same window as an Excel workbook. */
    downloadItemCardXlsx: (itemId: string, params: Omit<ItemCardParams, 'cursor' | 'order'> = {}) =>
      fetcher<DownloadedFile>(`/items/${itemId}/card.xlsx${qs({ ...params })}`),
    itemCard: (itemId: string, params: ItemCardParams = {}) => fetcher<ItemCard>(`/items/${itemId}/card${qs({ ...params })}`),
    /** STORES_MANAGER only (D-039). The template in the caller's language, with the company's custom field columns. */
    downloadImportTemplate: (kind: ImportKindValue) => fetcher<DownloadedFile>(`/imports/templates/${kind}.xlsx`),
    /** multipart/form-data: `kind`, `projectId?` and the file part `file`. The job comes back with its issues. */
    uploadImport: (form: FormData) => fetcher<ImportJobDto>('/imports', { method: 'POST', body: form }),
    /** The newest jobs, with issue counts and no issues. */
    /** M23 Task 10 (D-129): a page of history; an API from before paging answers the bare array. */
    listImportPage: async (params: PageParams): Promise<ImportJobPage> => {
      const answer = await fetcher<ImportJobPage | ImportJobListItem[]>(`/imports${qs({ ...params })}`);
      return Array.isArray(answer) ? { imports: answer, nextCursor: null } : answer;
    },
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
