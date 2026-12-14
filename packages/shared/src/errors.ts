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
  /** D-094: signup without an email (the owner must give one). Staff creation still uses CONTACT_REQUIRED. */
  EMAIL_REQUIRED: 'EMAIL_REQUIRED',
  /**
   * M8 Task 9: HTTP 403. The user signed in with a temporary password (set when MANAGEMENT created the
   * account or reset its password) and must change it first. Every authenticated route answers this except
   * POST /auth/change-password, POST /auth/logout, GET /me and PATCH /me/locale. A sync push is refused as a
   * whole with it, nothing recorded; the client keeps its queue and sends it again after the change.
   */
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
  /** M8 Task 9: HTTP 401 from POST /auth/change-password only. The current password was wrong; the session stays valid. */
  WRONG_CURRENT_PASSWORD: 'WRONG_CURRENT_PASSWORD',
  /** M8 Task 9: HTTP 409. MANAGEMENT cannot reset their own password through the reset route; they change it instead. */
  CANNOT_RESET_OWN_PASSWORD: 'CANNOT_RESET_OWN_PASSWORD',
  /**
   * M8 Task 11: HTTP 400 from POST /auth/reset-password only. The link is unknown, used, voided by a newer
   * request, past its 30 minutes, or its user is deactivated; one code for all, so the answer reveals nothing.
   */
  RESET_LINK_INVALID: 'RESET_LINK_INVALID',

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

  /** The movement has already been voided; a movement can be voided once. */
  MOVEMENT_ALREADY_VOIDED: 'MOVEMENT_ALREADY_VOIDED',
  /** The movement's type cannot be voided or corrected (a VOID itself, or a transfer movement). */
  MOVEMENT_NOT_VOIDABLE: 'MOVEMENT_NOT_VOIDABLE',
  /** Voiding or correcting would break later records that depend on this movement (e.g. a return referencing an issue). */
  MOVEMENT_HAS_DEPENDENTS: 'MOVEMENT_HAS_DEPENDENTS',
  /** A direct void or correction was attempted after the 24-hour edit window; an edit request is required. */
  EDIT_WINDOW_CLOSED: 'EDIT_WINDOW_CLOSED',
  /** A return's sourceMovementId is not an ISSUE of the same item in the same project. */
  RETURN_SOURCE_INVALID: 'RETURN_SOURCE_INVALID',
  /** The returned quantity, with earlier returns, exceeds the quantity of the source issue. */
  RETURN_EXCEEDS_ISSUED: 'RETURN_EXCEEDS_ISSUED',
  /** The movement already has a pending edit request. */
  EDIT_REQUEST_PENDING: 'EDIT_REQUEST_PENDING',
  /** The edit request has already been decided or cancelled, so it cannot be decided or cancelled again. */
  EDIT_REQUEST_NOT_PENDING: 'EDIT_REQUEST_NOT_PENDING',
  /** A transfer names the same project as source and destination. */
  TRANSFER_SAME_PROJECT: 'TRANSFER_SAME_PROJECT',
  /** The transfer is no longer DISPATCHED, so it cannot be received or cancelled. */
  TRANSFER_NOT_IN_TRANSIT: 'TRANSFER_NOT_IN_TRANSIT',
  /** The received lines do not match the transfer's dispatched lines (missing, unknown, or over-received). */
  TRANSFER_LINES_MISMATCH: 'TRANSFER_LINES_MISMATCH',
  /** The project cannot be archived while transfers to or from it are still in transit. */
  PROJECT_HAS_TRANSFERS_IN_TRANSIT: 'PROJECT_HAS_TRANSFERS_IN_TRANSIT',

  /** The company currency cannot change once the company has movements. HTTP 409, details: { movements }. */
  CURRENCY_LOCKED: 'CURRENCY_LOCKED',
  /** The timezone is not a known IANA zone name. */
  INVALID_TIMEZONE: 'INVALID_TIMEZONE',
  /** The project already has this block, floor or element value. */
  PROJECT_LIST_VALUE_TAKEN: 'PROJECT_LIST_VALUE_TAKEN',
  /** A movement tag names a block, floor or element missing from the project's list. details: { field: 'block'|'floor'|'element', value }. */
  TAG_NOT_IN_PROJECT_LIST: 'TAG_NOT_IN_PROJECT_LIST',
  /** The project already has a plan line for this item and block/element combination. */
  PLAN_LINE_TAKEN: 'PLAN_LINE_TAKEN',
  /** An issue would exceed the plan; a manager must approve. details: { lines: [{ planLineId, planned, actual, requested }] }. */
  PLAN_APPROVAL_REQUIRED: 'PLAN_APPROVAL_REQUIRED',
  /** The asset has fewer unassigned units than the assignment asks for. */
  ASSET_INSUFFICIENT_QTY: 'ASSET_INSUFFICIENT_QTY',
  /** The asset assignment has already been returned. */
  ASSET_ASSIGNMENT_RETURNED: 'ASSET_ASSIGNMENT_RETURNED',
  /** The asset's total quantity cannot drop below the units currently assigned. */
  ASSET_QTY_BELOW_ASSIGNED: 'ASSET_QTY_BELOW_ASSIGNED',
  /** The asset is deactivated: it cannot be assigned until reactivated (returns still work). */
  ASSET_INACTIVE: 'ASSET_INACTIVE',
  /** A report result exceeds the row cap (D-030). details: { count, limit }. The user narrows the filters. */
  REPORT_TOO_LARGE: 'REPORT_TOO_LARGE',
  /** A PDF or Excel export could not be produced. */
  EXPORT_FAILED: 'EXPORT_FAILED',

  /** The company already has a custom field with this key for this entity (D-035). */
  CUSTOM_FIELD_KEY_TAKEN: 'CUSTOM_FIELD_KEY_TAKEN',
  /** The company already has 50 custom field definitions for this entity, active or not. */
  CUSTOM_FIELD_LIMIT: 'CUSTOM_FIELD_LIMIT',
  /** Custom field values failed the company's definitions. details: { fields: [{ key, reason: 'UNKNOWN'|'REQUIRED'|'TYPE'|'OPTION' }] }. */
  CUSTOM_FIELD_INVALID: 'CUSTOM_FIELD_INVALID',

  /** An upload is over the 5 MB cap (D-039). Refused before the file is read. */
  FILE_TOO_LARGE: 'FILE_TOO_LARGE',
  /** The upload is not a readable .xlsx workbook. */
  IMPORT_FILE_INVALID: 'IMPORT_FILE_INVALID',
  /** A required column is missing, or two headers map to one column. details: { missing?: string[], duplicate?: string[] }. */
  IMPORT_TEMPLATE_MISMATCH: 'IMPORT_TEMPLATE_MISMATCH',
  /** The sheet has more than 5,000 data rows. details: { rows, max }. */
  IMPORT_TOO_LARGE: 'IMPORT_TOO_LARGE',
  /** The sheet has no data row below the header (only the example row, or nothing). No job is created. */
  IMPORT_NO_ROWS: 'IMPORT_NO_ROWS',
  /** The import has errors and cannot be committed. */
  IMPORT_HAS_ERRORS: 'IMPORT_HAS_ERRORS',
  /** The import would take ledgers below zero and the commit did not acknowledge it (D-042). */
  IMPORT_NEGATIVE_NOT_ACCEPTED: 'IMPORT_NEGATIVE_NOT_ACCEPTED',
  /** The import was already committed. */
  IMPORT_ALREADY_COMMITTED: 'IMPORT_ALREADY_COMMITTED',

  /** An offline command was recorded on another device than the session's (D-044). The command is not applied. */
  SYNC_WRONG_DEVICE: 'SYNC_WRONG_DEVICE',
  /** More than 50 commands in one sync request (D-044). HTTP 422, nothing applied. details: { count, max }. */
  SYNC_BATCH_TOO_LARGE: 'SYNC_BATCH_TOO_LARGE',
  /** An offline command's type is not one the server knows (D-044). The command is not applied. */
  SYNC_UNKNOWN_TYPE: 'SYNC_UNKNOWN_TYPE',
  /**
   * An offline command id is already recorded for another command type or another user (D-044, Ruling
   * T1b-a). Not applied, and the recorded result is not disclosed. HTTP 409 online; REJECTED in a sync.
   */
  SYNC_ID_CONFLICT: 'SYNC_ID_CONFLICT',
  /**
   * A request body is larger than its route accepts (D-044: 2 MB for POST /sync/commands, the 100 KB
   * default elsewhere). HTTP 413, nothing read. The sync client narrows its batch and sends again.
   */
  REQUEST_TOO_LARGE: 'REQUEST_TOO_LARGE',
  /**
   * Client-side only, never sent by the server (D-046, Ruling F-1): a queued entry the server kept leaving
   * unanswered (three runs in a row stopped at it), or refused at request level when sent alone, is moved
   * to the sync issues so it no longer holds up the entries behind it. details: { lastError: { code, status } }.
   */
  SYNC_STUCK: 'SYNC_STUCK',

  /**
   * M6 billing. SUBSCRIPTION_READ_ONLY (above) is HTTP 403 with details { status } on every write and
   * export route when the effective subscription is READ_ONLY or CANCELLED, and REJECTED per command in a
   * sync (D-049); the web client pauses its sync queue on it rather than raising a sync issue.
   */
  /** An upgrade was asked for in GRACE, READ_ONLY or CANCELLED: the renewal is paid first, choosing the plan at checkout. */
  SUBSCRIPTION_RENEWAL_DUE: 'SUBSCRIPTION_RENEWAL_DUE',
  /** Outside the trial, extra seats are bought (an invoice), not raised by editing the project. */
  EXTRA_SEATS_PAYMENT_REQUIRED: 'EXTRA_SEATS_PAYMENT_REQUIRED',
  /** M8 R4: outside the trial, extra projects are bought (an EXTRA_PROJECT invoice), not raised. details: { status }. */
  EXTRA_PROJECTS_PAYMENT_REQUIRED: 'EXTRA_PROJECTS_PAYMENT_REQUIRED',
  /** M8 R4: lowering extra projects would leave more ACTIVE projects than the limit. details: { active, max }. */
  EXTRA_PROJECTS_IN_USE: 'EXTRA_PROJECTS_IN_USE',
  /** M8 T4-b: a purchase would take the company past 500 extra projects. details: { current, qty, max }. */
  EXTRA_PROJECTS_MAX: 'EXTRA_PROJECTS_MAX',
  /** The smaller plan does not fit. details: { activeProjects, maxProjects, projects: [{ id, name }], seatOverflows: [{ projectId, used, total }] }. */
  PLAN_DOWNGRADE_BLOCKED: 'PLAN_DOWNGRADE_BLOCKED',
  /** The cancelled company's one data export has already been requested. */
  EXPORT_ALREADY_REQUESTED: 'EXPORT_ALREADY_REQUESTED',
  /** The cancelled company's one data export has already been produced. */
  EXPORT_ALREADY_USED: 'EXPORT_ALREADY_USED',
  /** The platform tried to export a company that has not requested its export. */
  EXPORT_NOT_REQUESTED: 'EXPORT_NOT_REQUESTED',
  /** A sheet of the company export is over 1,000,000 rows. */
  EXPORT_TOO_LARGE: 'EXPORT_TOO_LARGE',
  /**
   * No online payment provider is configured (only a manual payment can be recorded), or the configured one
   * could not be reached or answered unusably (timeout, network error, 5xx, 429, a refused API key). HTTP 503.
   */
  PAYMENT_PROVIDER_UNAVAILABLE: 'PAYMENT_PROVIDER_UNAVAILABLE',
  /** The payment provider needs an email and the user has none: the request must carry one. */
  BILLING_EMAIL_REQUIRED: 'BILLING_EMAIL_REQUIRED',
  /** A payment webhook's signature did not verify. Nothing is recorded. */
  WEBHOOK_SIGNATURE_INVALID: 'WEBHOOK_SIGNATURE_INVALID',
  /** The invoice is paid, voided or otherwise not open for payment. */
  INVOICE_NOT_PAYABLE: 'INVOICE_NOT_PAYABLE',
  /**
   * D-050/D-051: the billing action does not apply in the subscription's current state (a checkout for another
   * plan while ACTIVE, an upgrade or seat purchase during the trial, a larger plan through the plan change, an
   * upgrade to a plan that is not larger, a second cancellation, an export request before cancelling). HTTP 409,
   * details: { status, reason }.
   */
  BILLING_ACTION_UNAVAILABLE: 'BILLING_ACTION_UNAVAILABLE',
  /**
   * D-052 (Task 5c): the payment provider refused to start this payment (a 4xx answer, a failed charge, or a
   * step this app does not support, such as an OTP). HTTP 422. Nothing was charged; the user can retry or pay
   * another way.
   */
  PAYMENT_REQUEST_DECLINED: 'PAYMENT_REQUEST_DECLINED',
  /**
   * D-053 (M6 final review, M2): the platform admin recorded a setup fee whose reference this company already
   * has on a setup fee. HTTP 409, details: { reference, invoiceId } (the existing SETUP_FEE invoice). Nothing
   * is recorded.
   */
  SETUP_FEE_ALREADY_RECORDED: 'SETUP_FEE_ALREADY_RECORDED',
  /**
   * M10 gap 7: the platform admin's authenticator code or recovery code was wrong, already used, or (for a code)
   * outside the accepted 30-second window. HTTP 401. Counts against the account's sign-in budget.
   * M14 (D-110): the same for a tenant user, at POST /auth/mfa/verify (401) and on the /me/mfa routes (401).
   */
  MFA_INVALID_CODE: 'MFA_INVALID_CODE',
  /**
   * M10 gap 7: the two-step sign-in token is missing, expired (5 minutes), for the wrong step, or revoked (an
   * enrolment completed or the admin's MFA was reset since). HTTP 401. Sign in with the password again.
   * M14 (D-110): the same for a tenant user's challenge at POST /auth/mfa/verify, which is single use: a challenge
   * that already signed in, or whose user signed in, out or was reset since, is refused with this code.
   */
  MFA_TOKEN_INVALID: 'MFA_TOKEN_INVALID',
  /**
   * M10 gap 10: the chosen password appears in a known data breach (Have I Been Pwned range API). HTTP 400, on
   * signup, change-password, reset-password and platform-admin creation; never on login. Fail-open: when the
   * service cannot be reached the password is accepted.
   */
  PASSWORD_BREACHED: 'PASSWORD_BREACHED',
  /**
   * D-095: signup with an email on a throwaway (disposable) domain, or a subdomain of one, from the vendored
   * disposable-email-domains list. HTTP 400, as PASSWORD_BREACHED (a server-side check on one field's value,
   * outside the schema; 422 stays for zod-shaped `details.fields`). Signup only; nothing is written.
   */
  DISPOSABLE_EMAIL: 'DISPOSABLE_EMAIL',
  /**
   * M11 Task 4 (Ruling M11-e): POST /auth/verify-email. The link is unknown, already used or replaced by a newer
   * one, past its 48 hours, sent to an address that is no longer the user's, or its user is deactivated; one
   * code for all, so the answer reveals nothing. HTTP 400. A new link comes from the banner (resend).
   */
  VERIFICATION_TOKEN_INVALID: 'VERIFICATION_TOKEN_INVALID',
  /** M11 Task 4: POST /me/verification-email for a user whose email is already verified. HTTP 409; nothing is sent. */
  ALREADY_VERIFIED: 'ALREADY_VERIFIED',
  /**
   * M11 Task 4 (Ruling M11-c): POST /me/verification-email for a user with no email (a phone-only account).
   * HTTP 409; nothing is sent. There is no SMS channel yet.
   */
  EMAIL_NOT_SET: 'EMAIL_NOT_SET',
  /**
   * M14 (Ruling M14-f, D-108): POST /auth/refresh or POST /auth/logout from another site. `Sec-Fetch-Site` is
   * `same-site` or `cross-site`, or (without it) `Origin` is neither the request's own origin nor in CORS_ORIGINS.
   * HTTP 403, deliberately not 401: the web client must not read it as a refused session and sign out.
   */
  CSRF_REJECTED: 'CSRF_REJECTED',
  /**
   * M14 (O1, D-110): POST /auth/login for a user with two-step sign-in on. HTTP 401, details: { mfaToken }. The password
   * was right, but no session exists yet: send a code (or a recovery code) with the token to POST /auth/mfa/verify
   * within 5 minutes. A 401, not a 200, so a client that does not know the step fails closed.
   */
  MFA_REQUIRED: 'MFA_REQUIRED',
  /** M14 (D-110): /me/mfa/enroll/confirm with no enrolment started, or /me/mfa/disable and /recovery-codes with no authenticator. HTTP 409. */
  MFA_NOT_ENROLLED: 'MFA_NOT_ENROLLED',
  /** M14 (D-110): /me/mfa/enroll/start or /confirm while two-step sign-in is already on. HTTP 409; disable it first. */
  MFA_ALREADY_ENROLLED: 'MFA_ALREADY_ENROLLED',
  /** M14 (D-110): POST /users/:id/mfa/reset on oneself. HTTP 409; a user turns their own off with /me/mfa/disable. */
  CANNOT_RESET_OWN_MFA: 'CANNOT_RESET_OWN_MFA',
  /** M15 (O1, D-121): POST /imports/:id/undo on a job that is not COMMITTED (INVALID or VALIDATED). HTTP 409. details: { id, status }. */
  IMPORT_NOT_COMMITTED: 'IMPORT_NOT_COMMITTED',
  /**
   * M15 (O1, D-121): POST /imports/:id/undo, or /commit, on a job already undone (REVERSED). HTTP 409. details: { id }.
   * Re-import the file as a new job instead.
   */
  IMPORT_ALREADY_REVERSED: 'IMPORT_ALREADY_REVERSED',
  /**
   * M15 (O1, C24, D-121): POST /imports/:id/undo more than 7 x 24 hours after the commit, or on a job committed before
   * imports were tagged (no row carries its id). HTTP 409. details: { id, committedAt }.
   */
  IMPORT_UNDO_EXPIRED: 'IMPORT_UNDO_EXPIRED',
  /**
   * M15 (O1, C22, C23, D-121): POST /imports/:id/undo refused because something since depends on what the import wrote.
   * HTTP 409; nothing is written. details: { id, reasons: [{ code, projectId?, itemId?, movementId?, itemCode?, assetId?, planLineId? }],
   * canDeactivate? } -- every reason, not only the first. `canDeactivate: true` (an ITEMS job with an ITEM_IN_USE
   * reason; deactivating keeps every item and its edits): send `deactivateItems: true` to deactivate the imported items instead.
   */
  IMPORT_UNDO_UNSAFE: 'IMPORT_UNDO_UNSAFE',
  /**
   * M15 (C14, D-123): POST /billing/invoices/:id/pay while any attempt of the company (for any invoice) is younger
   * than PAYMENT_HOLD_MS (180 s) and not known to have failed (a second M-Pesa prompt could charge twice). HTTP 409;
   * nothing is written.
   * details: { retryAfterSeconds } (whole seconds, at least 1).
   */
  PAYMENT_IN_PROGRESS: 'PAYMENT_IN_PROGRESS',
  /** M15 (C18, D-123): POST /billing/invoices/:id/pay with MPESA for a company whose country is set and is not KE. HTTP 422. */
  PAYMENT_METHOD_UNAVAILABLE: 'PAYMENT_METHOD_UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
