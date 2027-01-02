import { z } from 'zod';
import { MovementDirection, ProjectStatus, ReturnReason, Role, TransferStatus } from '../enums';
import { invoiceSchema } from './billing';
import { calendarDay } from './movement';
import { nextCursorSchema } from './paging';
import { platformCompanyRowSchema } from './platform';

/**
 * M15 Task 13 (C8 responses, D-129): what the main resources answer, as strict zod schemas. C8 rules out OpenAPI
 * and a `/v1`; these are the contract instead. The web's response types are `z.infer` of them, and each e2e
 * `.parse`s its endpoint's body, so a key the API adds, drops or renames fails a test here rather than a screen.
 *
 * Wire forms: instants are ISO strings, decimals are strings, ids are uuids. A movement `type` is a plain string,
 * not the enum, so a newer API's type does not fail an older client's parse.
 */
/** What a client may send for a schema (`z.input`), for a package that does not depend on zod itself: the web's body types. */
export type SchemaInput<T extends z.ZodTypeAny> = z.input<T>;

const instant = z.string().datetime();
const decimal = z.string();
const uuid = z.string().uuid();
/** The edit version (O8, D-128) a save sends back. */
const version = z.number().int().nonnegative();

// ---------------------------------------------------------------- catalog

/** One item as the list, create and update answer it. Either name may be null, not both. */
export const itemSchema = z
  .object({
    id: uuid,
    code: z.string(),
    nameEn: z.string().nullable(),
    nameAr: z.string().nullable(),
    categoryId: uuid,
    unit: z.string(),
    minQty: decimal.nullable(),
    tracksExpiry: z.boolean(),
    dimensions: z.string().nullable(),
    pcsPerBox: z.number().int().nullable(),
    m2PerBox: decimal.nullable(),
    imageUrl: z.string().nullable(),
    notes: z.string().nullable(),
    customFields: z.record(z.string(), z.string().nullable()).nullable(),
    active: z.boolean(),
    version,
    createdAt: instant,
    updatedAt: instant,
  })
  .strict();
export type ItemResponse = z.infer<typeof itemSchema>;

/** `GET /catalog/items/:id`: the item and whether it has movements (which freezes its code, section 7.1). */
export const itemDetailSchema = itemSchema.extend({ hasMovements: z.boolean() }).strict();
export type ItemDetailResponse = z.infer<typeof itemDetailSchema>;

/** `GET /catalog/items`, keyset-paged by `(code, id)`. */
export const itemSummarySchema = itemSchema
  .pick({ id: true, code: true, nameEn: true, nameAr: true, unit: true, tracksExpiry: true, active: true })
  .strict();
export type ItemSummaryResponse = z.infer<typeof itemSummarySchema>;

/** `GET /catalog/items`. A row is what the list and the pickers show (M29, D-210); the rest is on the item itself. */
export const itemPageSchema = z.object({ items: z.array(itemSummarySchema), nextCursor: nextCursorSchema }).strict();
export type ItemPageResponse = z.infer<typeof itemPageSchema>;

/** `GET /catalog/items/code-suggestion` (M37, D-235): a code nothing uses yet. Saving still checks it. */
export const itemCodeSuggestionSchema = z.object({ code: z.string() }).strict();
export type ItemCodeSuggestion = z.infer<typeof itemCodeSuggestionSchema>;

/** `GET /catalog/items/same-name` (M37, D-235): the first few items that already have one of the names. */
export const itemSameNameSchema = z.object({ items: z.array(itemSummarySchema) }).strict();
export type ItemSameName = z.infer<typeof itemSameNameSchema>;

// ---------------------------------------------------------------- the item card

const balanceFigures = z.object({ qty: decimal, avgCost: decimal, value: decimal }).strict();

/** `provisional` is true while any receipt in scope still waits for a price (section 7.3). */
export const stockBalanceSchema = balanceFigures.extend({ provisional: z.boolean() }).strict();
export type StockBalanceResponse = z.infer<typeof stockBalanceSchema>;

/** `GET /stock/balance`: the cached balance behind the over-issue warning, and the quantity in transit (section 7.5). */
export const stockBalanceLookupSchema = stockBalanceSchema.extend({ inTransitQty: decimal }).strict();
export type StockBalanceLookupResponse = z.infer<typeof stockBalanceLookupSchema>;

/** The server's verdict on what the reader may do to a card row (`actionsFor`). */
export const cardRowActionsSchema = z.object({ void: z.boolean(), correct: z.boolean(), requestEdit: z.boolean() }).strict();

export const cardRowSchema = z
  .object({
    id: uuid,
    type: z.string(),
    direction: z.nativeEnum(MovementDirection),
    projectId: uuid,
    qty: decimal,
    /** What was entered; `unitCost` is what the replay valued the movement at. */
    unitPrice: decimal.nullable(),
    unitCost: decimal.nullable(),
    totalValue: decimal.nullable(),
    pricePending: z.boolean(),
    occurredAt: instant,
    docNo: z.string().nullable(),
    supplier: z.string().nullable(),
    /** A receipt's expiry day, YYYY-MM-DD. */
    expiryDate: z.string().nullable(),
    block: z.string().nullable(),
    floor: z.string().nullable(),
    apartment: z.string().nullable(),
    element: z.string().nullable(),
    supervisor: z.string().nullable(),
    customFields: z.record(z.string(), z.string().nullable()).nullable(),
    /** Reversed by a VOID (section 7.4): shown struck through, not hidden. */
    voided: z.boolean(),
    voidReason: z.string().nullable(),
    /** Why an adjustment was recorded, or a return made; null for a VOID, whose reason is on the row it reverses. */
    reason: z.string().nullable(),
    returnReason: z.nativeEnum(ReturnReason).nullable(),
    returnNote: z.string().nullable(),
    transferId: uuid.nullable(),
    /** False for a row the replay left out; `runningBalance` is null for exactly those rows. */
    inBalance: z.boolean(),
    /** The running balance went below zero here. Reported, never an error (section 14). */
    negative: z.boolean(),
    runningBalance: balanceFigures.nullable(),
    actions: cardRowActionsSchema,
    /** An edit request for this row waits for a decision (D-218); `requestEdit` is then false. */
    changeRequested: z.boolean(),
  })
  .strict();
export type CardRowResponse = z.infer<typeof cardRowSchema>;

/** `GET /items/:id/card`. */
export const itemCardResponseSchema = z
  .object({
    rows: z.array(cardRowSchema),
    /** Carried into a date window; a windowed card that opens at zero is wrong. */
    openingBalance: balanceFigures,
    /** Closing balance of the window, the same on every page. */
    balance: stockBalanceSchema,
    pricePendingCount: z.number().int().nonnegative(),
    nextCursor: nextCursorSchema,
  })
  .strict();
export type ItemCardResponse = z.infer<typeof itemCardResponseSchema>;

// ---------------------------------------------------------------- projects and users

export const projectSchema = z
  .object({
    id: uuid,
    name: z.string(),
    status: z.nativeEnum(ProjectStatus),
    extraSeats: z.number().int().nonnegative(),
    storekeeperCanEnterPrices: z.boolean(),
    requireApprovalOverPlan: z.boolean(),
    version,
    createdAt: instant,
    updatedAt: instant,
  })
  .strict();
export type ProjectResponse = z.infer<typeof projectSchema>;

/** `GET /projects`. `usage` is sent to company-wide roles only; `max` is null on a plan with no project limit. */
export const projectListSchema = z
  .object({
    projects: z.array(projectSchema),
    usage: z
      .object({ used: z.number().int().nonnegative(), max: z.number().int().nonnegative().nullable(), extraProjects: z.number().int().nonnegative() })
      .strict()
      .optional(),
  })
  .strict();
export type ProjectListResponse = z.infer<typeof projectListSchema>;

/**
 * A user as the API answers one. Never a password hash, session version or device id. The last sign-in's device,
 * label and IP (O6, D-109) and `mfaEnrolled` (D-110) are in `GET /users` for MANAGEMENT only; absent otherwise.
 */
export const userSchema = z
  .object({
    id: uuid,
    name: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    role: z.nativeEnum(Role),
    homeProjectId: uuid.nullable(),
    locale: z.string(),
    active: z.boolean(),
    lastLoginAt: instant.nullable(),
    lastLoginDeviceId: z.string().nullable().optional(),
    lastLoginDevice: z.string().nullable().optional(),
    lastLoginIp: z.string().nullable().optional(),
    mfaEnrolled: z.boolean().optional(),
    /** M17 (M17-i): in `GET /users` only, for every caller: the person was de-identified (privacy:anonymise-user). */
    deIdentified: z.boolean().optional(),
    createdAt: instant,
    updatedAt: instant,
  })
  .strict();
export type UserResponse = z.infer<typeof userSchema>;

/** `GET /users`. `seats` is for `?projectId`, else the caller's home project, else null. */
export const userListSchema = z
  .object({
    users: z.array(userSchema),
    seats: z.object({ used: z.number().int().nonnegative(), total: z.number().int().nonnegative() }).strict().nullable(),
  })
  .strict();
export type UserListResponse = z.infer<typeof userListSchema>;

/**
 * `POST /users`: the only answer that ever carries `temporaryPassword`. M27 (D-198): `invited` is true when a
 * set-password link was emailed to the new user (an email address and a configured provider), false otherwise.
 */
export const createdUserSchema = z.object({ user: userSchema, temporaryPassword: z.string(), invited: z.boolean() }).strict();
export type CreatedUserResponse = z.infer<typeof createdUserSchema>;

/** `PATCH /users/:id`, deactivate and reactivate. `reauthRequired` is the server's decision. */
export const userChangeSchema = z.object({ user: userSchema, reauthRequired: z.boolean() }).strict();
export type UserChangeResponse = z.infer<typeof userChangeSchema>;

// ---------------------------------------------------------------- transfers

const ref = z.object({ id: uuid, name: z.string() }).strict();

export const transferLineViewSchema = z
  .object({
    id: uuid,
    item: z.object({ id: uuid, code: z.string(), nameEn: z.string().nullable(), nameAr: z.string().nullable(), unit: z.string() }).strict(),
    sentQty: decimal,
    receivedQty: decimal.nullable(),
    shortQty: decimal.nullable(),
    shortValue: decimal.nullable(),
  })
  .strict();

/** `GET /transfers/:id`, and what dispatch, receive, receive-rest and cancel answer. `canReceive`, `canReceiveRest` and `canCancel` are the server's verdicts. */
export const transferViewSchema = z
  .object({
    id: uuid,
    status: z.nativeEnum(TransferStatus),
    from: ref,
    to: ref,
    occurredAt: instant,
    docNo: z.string().nullable(),
    note: z.string().nullable(),
    dispatchedBy: ref,
    receivedAt: instant.nullable(),
    receivedBy: ref.nullable(),
    cancelledAt: instant.nullable(),
    cancelledBy: ref.nullable(),
    cancelReason: z.string().nullable(),
    createdAt: instant,
    hasDiscrepancy: z.boolean(),
    /** The server's sum; the client only displays it. */
    discrepancyValue: decimal,
    canReceive: z.boolean(),
    canCancel: z.boolean(),
    /** D-239: short, and this reader may receive what has arrived since. */
    canReceiveRest: z.boolean(),
    /** D-239: the destination is archived, which is why what is missing cannot be received. */
    toArchived: z.boolean(),
    lines: z.array(transferLineViewSchema),
  })
  .strict();
export type TransferViewResponse = z.infer<typeof transferViewSchema>;

// ---------------------------------------------------------------- all movements (M38)

/**
 * One row of `GET /movements` (D-241): a movement with its item and project named. The marks are the item card's; there
 * is no running balance, which has no meaning across items, and no row action: those stay on the card.
 */
export const movementListRowSchema = z
  .object({
    id: uuid,
    type: z.string(),
    direction: z.nativeEnum(MovementDirection),
    occurredAt: instant,
    project: ref,
    item: z.object({ id: uuid, code: z.string(), nameEn: z.string().nullable(), nameAr: z.string().nullable(), unit: z.string() }).strict(),
    qty: decimal,
    unitPrice: decimal.nullable(),
    unitCost: decimal.nullable(),
    totalValue: decimal.nullable(),
    pricePending: z.boolean(),
    supplier: z.string().nullable(),
    docNo: z.string().nullable(),
    block: z.string().nullable(),
    floor: z.string().nullable(),
    apartment: z.string().nullable(),
    element: z.string().nullable(),
    supervisor: z.string().nullable(),
    customFields: z.record(z.string(), z.string().nullable()).nullable(),
    voided: z.boolean(),
    voidReason: z.string().nullable(),
    /** Null for a VOID, whose reason is on the row it reverses. */
    reason: z.string().nullable(),
    returnReason: z.nativeEnum(ReturnReason).nullable(),
    returnNote: z.string().nullable(),
    transferId: uuid.nullable(),
    /** The receipt or issue of several items the row is a line of (D-240); its note's reference is then this id's (D-244). */
    documentId: uuid.nullable(),
  })
  .strict();
export type MovementListRow = z.infer<typeof movementListRowSchema>;

/** `GET /movements`, newest first. */
export const movementListSchema = z.object({ rows: z.array(movementListRowSchema), nextCursor: nextCursorSchema }).strict();
export type MovementListResponse = z.infer<typeof movementListSchema>;

// ---------------------------------------------------------------- global search (M23-b)

/**
 * `GET /search?q=`: up to five of each group, items by code then name, transfers and receipts and other movements
 * newest first. The item names are nullable as `itemSchema` types them (either may be null, not both). `day` is the
 * company's calendar day of `occurredAt` (D-024), not a UTC date. A term of eight hexadecimal characters is also a note's
 * reference (D-244): up to five transfers and five lines found by it come first, with the `reference`, and with no `docNo`
 * where none was entered. `voided` is true only there, for an entry that no longer counts but whose paper is around.
 */
export const globalSearchResponseSchema = z
  .object({
    items: z.array(z.object({ id: uuid, code: z.string(), nameEn: z.string().nullable(), nameAr: z.string().nullable(), active: z.boolean() }).strict()),
    transfers: z.array(
      z
        .object({
          id: uuid,
          docNo: z.string().nullable(),
          reference: z.string().nullable(),
          status: z.nativeEnum(TransferStatus),
          fromProjectName: z.string(),
          toProjectName: z.string(),
          day: calendarDay,
        })
        .strict(),
    ),
    movements: z.array(
      z
        .object({
          id: uuid,
          docNo: z.string().nullable(),
          reference: z.string().nullable(),
          voided: z.boolean(),
          type: z.string(),
          itemId: uuid,
          itemCode: z.string(),
          itemNameEn: z.string().nullable(),
          itemNameAr: z.string().nullable(),
          projectId: uuid,
          projectName: z.string(),
          day: calendarDay,
        })
        .strict(),
    ),
  })
  .strict();
export type GlobalSearchResponse = z.infer<typeof globalSearchResponseSchema>;

// ---------------------------------------------------------------- the three opt-in pages (C12)

/**
 * One asset as `GET /assets` lists it (D-028). `availableQty` and `value` are null for a STOREKEEPER or ACCOUNTANT
 * (O4, D-107): their figures count only their home project's assignments, and those two need every project's.
 */
export const assetSchema = z
  .object({
    id: uuid,
    name: z.string(),
    category: z.string().nullable(),
    unitPrice: decimal,
    totalQty: z.number().int().nonnegative(),
    outstandingQty: z.number().int().nonnegative(),
    lostQty: z.number().int().nonnegative(),
    availableQty: z.number().int().nullable(),
    value: decimal.nullable(),
    active: z.boolean(),
  })
  .strict();
export type AssetResponse = z.infer<typeof assetSchema>;

/** `GET /assets` with neither `limit` nor `cursor`: the bare array, by name (the old answer). */
export const assetListSchema = z.array(assetSchema);

/** `GET /assets?limit=` or `?cursor=`: newest first, keyset-paged by `(createdAt, id)`. */
export const assetPageSchema = z.object({ assets: z.array(assetSchema), nextCursor: nextCursorSchema }).strict();
export type AssetPage = z.infer<typeof assetPageSchema>;

/** `GET /billing/invoices` with neither key: every invoice, newest (highest number) first (the old answer). */
export const invoiceListSchema = z.object({ invoices: z.array(invoiceSchema) }).strict();
export type InvoiceList = z.infer<typeof invoiceListSchema>;

/** `GET /billing/invoices?limit=` or `?cursor=`: the same order, keyset-paged by `number`. */
export const invoicePageSchema = z.object({ invoices: z.array(invoiceSchema), nextCursor: nextCursorSchema }).strict();
export type InvoicePage = z.infer<typeof invoicePageSchema>;

/** `GET /platform/companies?limit=` or `?cursor=`: newest first, keyset-paged by `(createdAt, id)`. */
export const platformCompanyPageSchema = z
  .object({ companies: z.array(platformCompanyRowSchema), nextCursor: nextCursorSchema })
  .strict();
export type PlatformCompanyPage = z.infer<typeof platformCompanyPageSchema>;
