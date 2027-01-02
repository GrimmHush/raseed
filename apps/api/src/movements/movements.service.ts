import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CustomFieldEntity,
  ERROR_CODES,
  MovementDirection,
  MovementType,
  Role,
  addDays,
  dayInZone,
  dec,
  fixedDirectionOf,
  roundQty,
  roundUnitCost,
  type CreateAdjustmentInput,
  type CreateIssueInput,
  type CreateIssueLinesInput,
  type CreateOpeningBalanceInput,
  type CreateReceiptInput,
  type CreateReceiptLinesInput,
  type CreateReturnFromSiteInput,
  type CreateReturnToSupplierInput,
  Decimal,
  type MovementDirectionValue,
  type MovementTypeValue,
  type SetReceiptPriceInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { isCheckViolation } from '../catalog/catalog-errors';
import { ItemsService } from '../catalog/items.service';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { PlansService } from '../plans/plans.service';
import { ProjectListsService } from '../project-lists/project-lists.service';
import { ValuationService, ledgerKey, type LedgerKey } from '../valuation/valuation.service';
import { joinSuppliers } from './supplier-key';

/** Everything a movement response carries. The valuation columns are read back after replay. */
const MOVEMENT_SELECT = {
  id: true,
  type: true,
  direction: true,
  projectId: true,
  itemId: true,
  qty: true,
  unitPrice: true,
  unitCost: true,
  totalValue: true,
  pricePending: true,
  occurredAt: true,
  createdAt: true,
  docNo: true,
  supplier: true,
  expiryDate: true,
  block: true,
  floor: true,
  apartment: true,
  element: true,
  supervisor: true,
  customFields: true,
  reason: true,
  sourceMovementId: true,
  returnReason: true,
  returnNote: true,
  voidsMovementId: true,
  replacesMovementId: true,
  documentId: true,
} satisfies Prisma.MovementSelect;

type MovementRow = Prisma.MovementGetPayload<{ select: typeof MOVEMENT_SELECT }>;

/**
 * The fields each type adds on top of what every movement carries. The shared fields are
 * excluded rather than merely overwritten, so no type-specific block can restate the
 * quantity, the direction or the date that `create` has already decided.
 */
export type TypeSpecific = Partial<
  Omit<
    Prisma.MovementUncheckedCreateInput,
    'companyId' | 'projectId' | 'itemId' | 'type' | 'direction' | 'qty' | 'occurredAt' | 'createdById' | 'clientCommandId'
  >
>;

/**
 * The direction a movement type fixes, or a thrown error when it fixes none.
 *
 * ADJUSTMENT and VOID carry their direction per row (D-010), so `fixedDirectionOf` returns
 * null for them. M1 ships neither, which is exactly why this throws rather than asserting
 * non-null with `!`: a `!` would pass review today and then file every adjustment as an IN
 * when M2 adds the type (pre-flight ruling F3).
 */
export function directionFor(type: MovementTypeValue): MovementDirectionValue {
  const direction = fixedDirectionOf(type);
  if (direction === null) {
    throw new Error(`movement type ${type} does not fix a direction; the caller must supply one (D-010)`);
  }
  return direction;
}

/**
 * Whether `occurredAt` is further in the past than the company's limit allows
 * (HANDOVER section 7.2: back-dating more than N days requires STORES_MANAGER).
 *
 * Counted in whole days, not elapsed milliseconds, because section 7.2 calls `occurredAt`
 * a business date and states the limit in days: a storekeeper on the 11th can still enter a
 * delivery note dated the 4th under a limit of 7, whatever the time of day either was entered.
 *
 * The days are the company's (D-024): both instants are read on its wall clock, so at 00:30 in
 * Nairobi "yesterday" is the Nairobi yesterday, not the UTC one. YYYY-MM-DD strings compare in
 * calendar order, so the comparison is a string comparison.
 */
export function isBeyondBackdateLimit(occurredAt: Date, limitDays: number, tz: string, now: Date = new Date()): boolean {
  return dayInZone(occurredAt, tz) < addDays(dayInZone(now, tz), -limitDays);
}

/** The shape AllExceptionsFilter renders for a ZodError, so a client handles one 422. */
function fieldInvalid(path: string): DomainException {
  return new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, {
    fields: [{ path, code: 'custom' }],
  });
}

function money(value: Prisma.Decimal | null): string | null {
  return value === null ? null : value.toString();
}

/** Decimals as strings and dates as ISO instants: the stored value, returned verbatim. */
function toResponse(row: MovementRow) {
  return {
    id: row.id,
    type: row.type,
    direction: row.direction,
    projectId: row.projectId,
    itemId: row.itemId,
    qty: row.qty.toString(),
    unitPrice: money(row.unitPrice),
    unitCost: money(row.unitCost),
    totalValue: money(row.totalValue),
    pricePending: row.pricePending,
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    docNo: row.docNo,
    supplier: row.supplier,
    expiryDate: row.expiryDate === null ? null : row.expiryDate.toISOString().slice(0, 10),
    block: row.block,
    floor: row.floor,
    apartment: row.apartment,
    element: row.element,
    supervisor: row.supervisor,
    customFields: row.customFields,
    reason: row.reason,
    sourceMovementId: row.sourceMovementId,
    returnReason: row.returnReason,
    returnNote: row.returnNote,
    voidsMovementId: row.voidsMovementId,
    replacesMovementId: row.replacesMovementId,
    documentId: row.documentId,
  };
}

/** A receipt or issue of several items (D-240): `id` is the `documentId` its movements share, in the order they were sent. */
export interface MovementDocument {
  id: string;
  movements: ReturnType<typeof toResponse>[];
}

/** Runs one line of a document: what refuses it carries `line`, its index as sent, beside its own details (D-240). */
async function onLine<T>(line: number, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw error instanceof DomainException ? error.withDetails({ line }) : error;
  }
}

/**
 * The append-only movement ledger (HANDOVER section 7.2). Every write runs inside the
 * request transaction the tenant interceptor opened, so the ledger lock, the inserted row,
 * the replayed valuation and the audit row commit together or not at all.
 */
@Injectable()
export class MovementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly items: ItemsService,
    private readonly valuation: ValuationService,
    private readonly audit: AuditService,
    private readonly lists: ProjectListsService,
    private readonly plans: PlansService,
    private readonly fields: CustomFieldsService,
  ) {}

  createOpeningBalance(input: CreateOpeningBalanceInput) {
    return this.createOne({ type: MovementType.OPENING_BALANCE, input });
  }

  async createReceipt(input: CreateReceiptInput) {
    return (await this.enterReceipts([input]))[0]!;
  }

  /** Several items on one delivery (D-240): every line is recorded, or none is. */
  async createReceiptLines({ lines, ...shared }: CreateReceiptLinesInput): Promise<MovementDocument> {
    const id = randomUUID();
    return { id, movements: await this.enterReceipts(lines.map((line) => ({ ...shared, ...line })), { documentId: id }) };
  }

  /** One receipt, or the lines of one document: the same project, date, paper and custom fields on each. */
  private async enterReceipts(inputs: CreateReceiptInput[], ctx: { documentId?: string } = {}) {
    const { projectId } = inputs[0]!;
    // The scope check first, as enterIssues does, so a foreign project is FORBIDDEN, not a field error.
    await this.projects.assertCanAccess(projectId);
    // Owner ruling O3 (D-106): a price on entry is held to the late-price rule. Refused, never stripped. In
    // `setPrice`'s order: an archived project is PROJECT_ARCHIVED first (`create` checks it again, cheaply).
    if (inputs.some((input) => input.unitPrice !== undefined)) {
      await this.projects.assertWritable(projectId);
      await this.assertMayEnterPrices(projectId);
    }
    const shared = await this.normaliseShared(MovementType.RECEIPT, inputs[0]!);
    return this.create(
      MovementType.RECEIPT,
      inputs.map((input) => ({ ...input, ...shared })),
      (input) => entryFor({ type: MovementType.RECEIPT, input }),
      ctx,
    );
  }

  /**
   * A new issue. `ctx.editRequestId` links the row to the approved ISSUE edit request it executes
   * (D-026); the approver is then the caller, so the plan check below passes them through.
   */
  async createIssue(input: CreateIssueInput, ctx: { editRequestId?: string } = {}) {
    return (await this.enterIssues([input], ctx))[0]!;
  }

  /**
   * Several items to one place (D-240): every line is recorded, or none is. A line beyond the plan refuses the whole
   * issue, like any other refusal: it is recorded alone, where approval can be asked for.
   */
  async createIssueLines({ lines, ...shared }: CreateIssueLinesInput): Promise<MovementDocument> {
    const id = randomUUID();
    return { id, movements: await this.enterIssues(lines.map((line) => ({ ...shared, ...line })), { documentId: id }) };
  }

  /** One issue, or the lines of one document: the same project, date, place and custom fields on each. */
  private async enterIssues(inputs: CreateIssueInput[], ctx: { editRequestId?: string; documentId?: string }) {
    // After the scope check, so a foreign project is FORBIDDEN rather than a tag error.
    await this.projects.assertCanAccess(inputs[0]!.projectId);
    const shared = await this.normaliseShared(MovementType.ISSUE, inputs[0]!);
    const entry = (input: CreateIssueInput): MovementEntry => {
      const mapped = entryFor({ type: MovementType.ISSUE, input });
      if (ctx.editRequestId !== undefined) mapped.specific.editRequestId = ctx.editRequestId;
      return mapped;
    };
    return this.create(MovementType.ISSUE, inputs.map((input) => ({ ...input, ...shared })), entry, {
      documentId: ctx.documentId,
      // Under the item's ledger lock, which every issue of the item takes, so two issues each within
      // plan alone serialise and the second reads the first's quantity (D-026, Review Focus 3).
      // After the insert (ruling M3a-R13), counting the new row, so the back-date and stock
      // refusals come first; throwing rolls the insert back. A storekeeper's direct correction
      // runs the same check on its replacement (ruling M3a-R10, CorrectionsService).
      afterInsert: (issue) =>
        this.plans.assertWithinPlan(
          issue.projectId,
          issue.itemId,
          { block: issue.block ?? null, element: issue.element ?? null },
          issue.qty,
        ),
    });
  }

  /**
   * The one place an entry is held to the company's rules before it is written, shared by a direct
   * entry and a correction's replacement so the two cannot drift. `entryFor` stays pure: this runs
   * first. An ISSUE is held to the project's lists (D-025); an ISSUE or RECEIPT's custom fields are
   * validated against the MOVEMENT definitions (D-035). The caller has already passed the scope
   * check. Other types pass through untouched.
   */
  async normaliseEntry(entry: EntryInput): Promise<EntryInput> {
    if (entry.type !== MovementType.RECEIPT && entry.type !== MovementType.ISSUE) return entry;
    return { type: entry.type, input: { ...entry.input, ...(await this.normaliseShared(entry.type, entry.input)) } } as EntryInput;
  }

  /** The part of `normaliseEntry` that every line of a document has in common, so it is read and checked once for them all. */
  private async normaliseShared(
    type: typeof MovementType.RECEIPT | typeof MovementType.ISSUE,
    input: Pick<CreateIssueInput, 'projectId' | 'block' | 'floor' | 'element' | 'customFields'>,
  ): Promise<Pick<CreateIssueInput, 'block' | 'floor' | 'element' | 'customFields'>> {
    const customFields = (await this.fields.validate(CustomFieldEntity.MOVEMENT, input.customFields, { mode: 'create' })) ?? undefined;
    if (type === MovementType.RECEIPT) return { customFields };
    const tags = await this.lists.normaliseIssueTags(input.projectId, { block: input.block, floor: input.floor, element: input.element });
    return { ...tags, customFields };
  }

  createReturnFromSite(input: CreateReturnFromSiteInput) {
    return this.createOne({ type: MovementType.RETURN_FROM_SITE, input }, { afterLock: () => this.assertReturnable(input) });
  }

  createReturnToSupplier(input: CreateReturnToSupplierInput) {
    return this.createOne({ type: MovementType.RETURN_TO_SUPPLIER, input });
  }

  /** The direction is the body's (D-010). An IN without a cost enters at the running average. */
  createAdjustment(input: CreateAdjustmentInput) {
    return this.createOne({ type: MovementType.ADJUSTMENT, input });
  }

  /** Live returns from site naming this issue. Voided returns restore returnable quantity. */
  async returnedQtyAgainst(issueId: string): Promise<Decimal> {
    const sum = await this.prisma.db.movement.aggregate({
      where: { sourceMovementId: issueId, type: MovementType.RETURN_FROM_SITE, voided: false },
      _sum: { qty: true },
    });
    return dec(sum._sum.qty ?? 0);
  }

  /** Live issues of an item in a project with quantity still returnable, newest first. */
  async returnableIssues(projectId: string, itemId: string) {
    await this.projects.assertCanAccess(projectId);
    // No single issue can take back more than the project still has out (`assertReturnable`).
    const outstanding = await this.outstandingQty(projectId, itemId);
    if (outstanding.lessThanOrEqualTo(0)) return [];
    const LIMIT = 50;
    const PAGE = 100;
    const out: {
      id: string;
      occurredAt: string;
      qty: string;
      returnedQty: string;
      returnableQty: string;
      block: string | null;
      element: string | null;
    }[] = [];
    for (let skip = 0; out.length < LIMIT; skip += PAGE) {
      const issues = await this.prisma.db.movement.findMany({
        where: { projectId, itemId, type: MovementType.ISSUE, voided: false },
        orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, occurredAt: true, qty: true, block: true, element: true },
        skip,
        take: PAGE,
      });
      for (const issue of issues) {
        const returned = await this.returnedQtyAgainst(issue.id);
        const returnable = Decimal.min(outstanding, dec(issue.qty).minus(returned));
        if (returnable.lessThanOrEqualTo(0)) continue;
        out.push({
          id: issue.id,
          occurredAt: issue.occurredAt.toISOString(),
          qty: issue.qty.toString(),
          returnedQty: returned.toString(),
          returnableQty: returnable.toString(),
          block: issue.block,
          element: issue.element,
        });
        if (out.length === LIMIT) break;
      }
      if (issues.length < PAGE) break;
    }
    return out;
  }

  /**
   * M38 (D-242): the suppliers named on the project's live receipts and returns to supplier, most recent first, one
   * spelling for each (`joinSuppliers`, the report's own rule), at most 200. Reads the 1,000 latest spellings, so a
   * project with more distinct ones may miss the oldest.
   */
  async suppliers(projectId: string): Promise<string[]> {
    await this.projects.assertCanAccess(projectId);
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ text: string; uses: number; last: Date }[]>`
      SELECT "supplier" AS "text", count(*)::int AS "uses", max("occurredAt") AS "last"
      FROM "movements"
      WHERE "companyId" = ${companyId}::uuid AND "projectId" = ${projectId}::uuid
        AND "type" IN ('RECEIPT', 'RETURN_TO_SUPPLIER') AND "voided" = false AND "supplier" <> ''
      GROUP BY "supplier"
      ORDER BY "last" DESC, "supplier"
      LIMIT 1000`;
    return [...joinSuppliers(rows).values()]
      .sort((a, b) => b.last.getTime() - a.last.getTime())
      .slice(0, 200)
      .map((s) => s.name);
  }

  /**
   * `returnableIssues` for many projects at once (D-045, Amendment B4): the offline reference
   * snapshot's copy of what the ReturnSourcePicker lists. The same predicate and order as
   * `returnableIssues` (a live ISSUE, its quantity less the live RETURN_FROM_SITE rows naming it,
   * above zero, and never more than the ledger still has out; newest first by occurredAt, createdAt, id) and the same fields plus the ledger, over
   * every item, limited to issues on or after `since` and to `perProject` rows per project. No
   * access check: the caller passes only projects the reader reaches.
   *
   * Three single-table reads joined here, not one SQL join, on purpose. The first form was a LATERAL
   * sum per issue, rescanned once per issue; where Postgres JIT-compiled it (an estimated cost over
   * `jit_above_cost`, as CI's fresh statistics gave) each rescan paid for it, 1.6-2.8 s for 2,000
   * issues instead of 10 ms. A scan and a GROUP BY have no rescans and no join for the planner to
   * choose badly. The returns are read for the same projects: a return names an issue of its own
   * project and item (`assertReturnable`), so none in another project can name one of these.
   */
  async returnableIssuesIn(projectIds: readonly string[], since: Date, perProject: number) {
    if (projectIds.length === 0) return [];
    const { companyId } = currentTenant();
    const scope = [...projectIds];
    const issues = await this.prisma.db.$queryRaw<
      { projectId: string; itemId: string; id: string; occurredAt: Date; qty: string; block: string | null; element: string | null }[]
    >`
      SELECT "projectId"::text AS "projectId", "itemId"::text AS "itemId", id::text AS id, "occurredAt",
        qty::text AS qty, block, element
      FROM "movements"
      WHERE "companyId" = ${companyId}::uuid
        AND "projectId" = ANY(${scope}::uuid[])
        AND "type" = 'ISSUE' AND "voided" = false
        AND "occurredAt" >= ${since}
      ORDER BY "projectId", "occurredAt" DESC, "createdAt" DESC, id DESC`;
    if (issues.length === 0) return [];
    const returnedRows = await this.prisma.db.$queryRaw<{ id: string; returned: string }[]>`
      SELECT "sourceMovementId"::text AS id, SUM(qty)::text AS returned
      FROM "movements"
      WHERE "companyId" = ${companyId}::uuid
        AND "projectId" = ANY(${scope}::uuid[])
        AND "type" = 'RETURN_FROM_SITE' AND "voided" = false
        AND "sourceMovementId" IS NOT NULL
      GROUP BY "sourceMovementId"`;
    const outstandingRows = await this.prisma.db.$queryRaw<{ projectId: string; itemId: string; qty: string }[]>`
      SELECT "projectId"::text AS "projectId", "itemId"::text AS "itemId",
        SUM(CASE WHEN "type" = 'ISSUE' THEN qty ELSE -qty END)::text AS qty
      FROM "movements"
      WHERE "companyId" = ${companyId}::uuid
        AND "projectId" = ANY(${scope}::uuid[])
        AND "type" IN ('ISSUE', 'RETURN_FROM_SITE') AND "voided" = false
      GROUP BY "projectId", "itemId"`;
    const outstandingOf = new Map(outstandingRows.map((r) => [`${r.projectId}:${r.itemId}`, dec(r.qty)]));
    const returnedBy = new Map(returnedRows.map((r) => [r.id, dec(r.returned)]));

    const out = [];
    const taken = new Map<string, number>();
    for (const issue of issues) {
      const count = taken.get(issue.projectId) ?? 0;
      if (count >= perProject) continue;
      const returned = returnedBy.get(issue.id) ?? dec(0);
      const returnable = Decimal.min(outstandingOf.get(`${issue.projectId}:${issue.itemId}`) ?? 0, dec(issue.qty).minus(returned));
      if (returnable.lessThanOrEqualTo(0)) continue;
      taken.set(issue.projectId, count + 1);
      out.push({
        projectId: issue.projectId,
        itemId: issue.itemId,
        id: issue.id,
        occurredAt: issue.occurredAt.toISOString(),
        qty: dec(issue.qty).toString(),
        returnedQty: returned.toString(),
        returnableQty: returnable.toString(),
        block: issue.block,
        element: issue.element,
      });
    }
    return out;
  }

  /**
   * Run under the ledger lock. The replay values a return at whatever sourceMovementId points
   * at (D-019), so this is the only guard that the source is a live ISSUE of this project and
   * item, that the return does not exceed what remains returnable, and is not dated before it.
   * Public for a correction whose replacement is a return: the same rules apply to it, checked
   * after the original's void flag is flipped, so a corrected return's own quantity reads as freed.
   *
   * With or without a source, a project never gets back more of an item than it issued (D-217): both limits hold, so
   * the same material cannot come back once against its issue and once more against none. `replaced` is the voided
   * return a correction replaces.
   */
  async assertReturnable(input: CreateReturnFromSiteInput, replaced?: { itemId: string; qty: Prisma.Decimal }): Promise<void> {
    const issue = await this.assertReturnSource(input);
    let returnable = await this.outstandingQty(input.projectId, input.itemId);
    // A ledger already over (an import, or returns from before the limit) can still be corrected, only never upwards.
    if (replaced?.itemId === input.itemId) returnable = Decimal.max(returnable, dec(replaced.qty));
    if (issue !== null) returnable = Decimal.min(returnable, dec(issue.qty).minus(await this.returnedQtyAgainst(issue.id)));
    if (roundQty(input.qty).greaterThan(returnable)) {
      throw DomainException.conflict(ERROR_CODES.RETURN_EXCEEDS_ISSUED, {
        // Imported history can hold more returns than issues; nothing can come back then, never "minus five".
        returnableQty: Decimal.max(returnable, 0).toString(),
      });
    }
    if (issue !== null && input.occurredAt < issue.occurredAt) throw fieldInvalid('occurredAt');
  }

  /** What the project's live issues of an item took out, less what its live returns from site brought back. */
  async outstandingQty(projectId: string, itemId: string): Promise<Decimal> {
    const sums = await this.prisma.db.movement.groupBy({
      by: ['type'],
      where: { companyId: currentTenant().companyId, projectId, itemId, voided: false, type: { in: [MovementType.ISSUE, MovementType.RETURN_FROM_SITE] } },
      _sum: { qty: true },
    });
    const of = (type: MovementTypeValue) => dec(sums.find((s) => s.type === type)?._sum.qty ?? 0);
    return of(MovementType.ISSUE).minus(of(MovementType.RETURN_FROM_SITE));
  }

  /**
   * The source half of `assertReturnable`: a named source must be a live ISSUE of the return's own project and item
   * (RETURN_SOURCE_INVALID otherwise; RLS makes another company's read as missing). Null when none is named. Also
   * called without the ledger lock when an edit request only proposes a return (D-021): the quantity half depends on
   * the target being voided first, so it waits for approval.
   */
  async assertReturnSource(
    input: Pick<CreateReturnFromSiteInput, 'sourceMovementId' | 'projectId' | 'itemId'>,
  ): Promise<{ id: string; qty: Prisma.Decimal; occurredAt: Date } | null> {
    if (input.sourceMovementId === undefined) return null;
    const issue = await this.prisma.db.movement.findFirst({
      where: { id: input.sourceMovementId },
      select: { type: true, voided: true, projectId: true, itemId: true, qty: true, occurredAt: true },
    });
    if (
      !issue ||
      issue.type !== MovementType.ISSUE ||
      issue.voided ||
      issue.projectId !== input.projectId ||
      issue.itemId !== input.itemId
    ) {
      throw DomainException.conflict(ERROR_CODES.RETURN_SOURCE_INVALID, {
        sourceMovementId: input.sourceMovementId,
      });
    }
    return { id: input.sourceMovementId, qty: issue.qty, occurredAt: issue.occurredAt };
  }

  /** One movement that is not part of a document. */
  private async createOne(entry: EntryInput, opts: { afterLock?: () => Promise<void> } = {}) {
    return (await this.create(entry.type, [entry.input], () => entryFor(entry), opts))[0]!;
  }

  /**
   * One path for every movement entered by hand, because the order of the steps IS the correctness
   * argument: a single row, or the lines of one document (D-240), which share a project and a date
   * and have an item each. It is also the reference caller of `insertMovement`, which the M2 flows
   * that write several rows (returns, corrections, transfers) follow in the same shape:
   *
   *  1. scope (FORBIDDEN), then project state (NOT_FOUND / PROJECT_ARCHIVED) -- before any lock,
   *     so a request that may not write here never takes the item-wide lock (which serialises
   *     every project's ledger of that item) or replays a ledger it cannot see;
   *  2. the ledger write locks (`lockLedgers`, every line's in one call, in the order every request
   *     shares) -- before anything this method decides on is read;
   *  3. per line, `insertMovement`: the same scope and project checks again (they are cheap, and no
   *     caller can skip them by going straight to it), the inactive item for an inbound row (HANDOVER
   *     section 7.1 lets an item with movements be deactivated, and stock on hand must stay
   *     issuable), the back-date limit, the available balance for an outbound row, the insert;
   *  4. per line, the replay, and for an outbound request its verdict on the final state
   *     (`assertNoNewNegatives`, D-016); then `afterInsert` (the over-plan check, ruling M3a-R13);
   *  5. the audit rows, one a movement, written only once every line survived every check.
   *
   * A document's item appears once (`eachItemOnce`), so each line is alone in its ledger: judging it
   * as it is written is judging the request's final state, and the refusal knows its line.
   */
  private async create<I extends MovementInput>(
    type: MovementTypeValue,
    inputs: readonly I[],
    entryOf: (input: I) => MovementEntry,
    opts: { documentId?: string; afterLock?: () => Promise<void>; afterInsert?: (input: I) => Promise<void> } = {},
  ) {
    // Decided by the pure `entryFor` before anything is read or locked: an unsupported type
    // fails without side effects. A type that fixes no direction (ADJUSTMENT) took the body's.
    const entries = inputs.map(entryOf);
    const { projectId } = inputs[0]!;
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);

    const available = await this.valuation.lockLedgers(inputs.map(({ itemId }) => ({ projectId, itemId }))).catch(async (error: unknown) => {
      // The lock refuses an unknown item without saying which. Only a refusal: a failed statement leaves nothing to read.
      if (opts.documentId !== undefined && error instanceof DomainException) {
        for (const [i, { itemId }] of inputs.entries()) await onLine(i, () => this.items.get(itemId));
      }
      throw error;
    });
    // Reads the rows the lock protects (issues, returned quantities), so it runs after it.
    await opts.afterLock?.();

    // Ids in ascending order: a document is read back by (createdAt, id), which is then the order of its lines even
    // where two share a millisecond.
    const ids = opts.documentId === undefined ? [] : inputs.map(() => randomUUID()).sort();
    const created: string[] = [];
    for (const [i, input] of inputs.entries()) {
      const { direction, specific } = entries[i]!;
      const write = async () => {
        const row = await this.insertMovement(
          type,
          direction,
          input,
          opts.documentId === undefined ? specific : { ...specific, id: ids[i], documentId: opts.documentId },
          { available: available.get(ledgerKey({ projectId, itemId: input.itemId })) },
        );
        await this.judge(direction, { projectId, itemId: input.itemId }, row.id);
        // Refusals that read the ledger WITH the new row (the over-plan check, ruling M3a-R13). Still
        // under the lock; throwing rolls the request back, insert included, before the audit row.
        await opts.afterInsert?.(input);
        return row.id;
      };
      created.push(await (opts.documentId === undefined ? write() : onLine(i, write)));
    }

    const movements = [];
    for (const id of created) {
      const movement = await this.read(id);
      await this.auditCreated(movement);
      movements.push(movement);
    }
    return movements;
  }

  /** Step 4 of `create`: the replay of the one ledger a new row is in, and the verdict on an outbound one. */
  private async judge(direction: MovementDirectionValue, key: LedgerKey, id: string): Promise<void> {
    if (direction === MovementDirection.IN) {
      // D-016's cheap half: an inbound movement raises the running balance from its own position
      // onward and leaves every earlier row untouched, so it can never add a negative position
      // and is not judged at all. `setPrice` exempts itself on the same argument. A non-empty
      // `negativeAt` here says the ledger was already negative, and this receipt is what repairs
      // it (HANDOVER section 14's imported ledger: reported, not refused).
      await this.valuation.recompute(key.projectId, key.itemId, { movementIds: [id] });
      return;
    }
    // The authoritative outbound check. The compare inside `insertMovement` is against the
    // CURRENT balance, which a back-dated outbound can satisfy while still driving the running
    // balance below zero at its own date -- a physically impossible ledger. What is refused is
    // a request that ADDS a negative position, not a movement made against a ledger that has
    // one (docs/DECISIONS.md D-016): 20 received against 10 historically over-issued is 10 on
    // hand, and those 10 must be issuable. The guard recomputes, and on the healthy ledger
    // stops there; only a ledger that reads negative after the write pays for rebuilding the
    // one before it. Throwing rolls the whole request back, insert included.
    await this.valuation.assertNoNewNegatives({ keys: [key], insertedIds: [id], voidedIds: [], replaces: [] });
  }

  /** The MOVEMENT_CREATED row of one entry, as `read` answers it after the replay. */
  private async auditCreated(movement: ReturnType<typeof toResponse>): Promise<void> {
    await this.audit.record({
      action: 'MOVEMENT_CREATED',
      entity: 'Movement',
      entityId: movement.id,
      after: {
        type: movement.type,
        projectId: movement.projectId,
        itemId: movement.itemId,
        qty: movement.qty,
        direction: movement.direction,
        unitPrice: movement.unitPrice,
        unitCost: movement.unitCost,
        totalValue: movement.totalValue,
        occurredAt: movement.occurredAt,
        reason: movement.reason,
        sourceMovementId: movement.sourceMovementId,
        returnReason: movement.returnReason,
        returnNote: movement.returnNote,
        ...(movement.documentId === null ? {} : { documentId: movement.documentId }),
      },
    });
  }

  /**
   * Validates and inserts one movement row: every check a single row needs, and nothing that
   * belongs to the request as a whole. In order:
   *
   *  1. scope (FORBIDDEN), then project state (NOT_FOUND / PROJECT_ARCHIVED);
   *  2. the item, refused for an inbound row when inactive -- unless `skipActiveCheck`, for a
   *     transfer's receiving side, which lands stock that already exists (Task 7);
   *  3. the back-date limit against the company setting;
   *  4. for an outbound row, the available balance -- unless `skipBalanceGuard`;
   *  5. the insert, with the movement CHECK constraints translated to a 422.
   *
   * PRECONDITION: the caller already holds the ledger lock of every ledger the request writes,
   * taken in ONE `ValuationService.lockLedgers` call before the first insert. This method takes
   * no lock, because a caller writing several ledgers must lock them all at once, in the one
   * order every request shares, or two requests can deadlock; and the item-active flag and the
   * balance it reads are only stable under that lock.
   *
   * It does not recompute, either: the caller judges the request's FINAL state, once, after all
   * its inserts, with `assertNoNewNegatives` -- passing every id it inserted and every row whose
   * `voided` flag it flipped -- or a plain `recompute` for an inbound-only request. `create` is
   * the reference caller.
   *
   * `available` is this ledger's quantity as `lockLedgers` returned it, so the caller's locked
   * read is not repeated. It must come from the lock taken in THIS request and must not be reused
   * after an earlier insert into the same ledger, whose effect it does not include; omitted, the
   * balance is read here (under the caller's lock, per the precondition above).
   *
   * `skipBalanceGuard` skips ONLY step 4 (controller ruling R1). It exists for a correction that
   * voids a row and inserts its replacement in one request: the replacement may use stock the
   * void restores, which the balance row does not show until the request recomputes. Skipping it
   * is never skipping the negative check -- the final-state guard stays authoritative on every
   * path, and is what refuses a replacement the restored stock does not cover.
   */
  async insertMovement(
    type: MovementTypeValue,
    direction: MovementDirectionValue,
    input: MovementInput,
    specific: TypeSpecific,
    opts: { skipActiveCheck?: boolean; skipBalanceGuard?: boolean; available?: Decimal } = {},
  ): Promise<{ id: string }> {
    const { projectId, itemId } = input;
    await this.projects.assertCanAccess(projectId);
    await this.projects.assertWritable(projectId);

    const item = await this.items.get(itemId);
    if (direction === MovementDirection.IN && !item.active && !opts.skipActiveCheck) {
      throw DomainException.conflict(ERROR_CODES.ITEM_INACTIVE, { itemId });
    }

    const { backdateLimitDays, timezone } = await this.prisma.db.company.findFirstOrThrow({
      select: { backdateLimitDays: true, timezone: true },
    });
    const { role, clientCommandId } = currentTenant();
    const userId = requireUserId();
    if (isBeyondBackdateLimit(input.occurredAt, backdateLimitDays, timezone) && role !== Role.STORES_MANAGER) {
      throw new DomainException(ERROR_CODES.BACKDATE_NOT_ALLOWED, HttpStatus.FORBIDDEN, {
        limitDays: backdateLimitDays,
      });
    }

    // Rounded at the boundary, so the value stored, the value replayed and the value
    // returned are one number (Review Focus 1). The schemas bound the scale, so this
    // cannot silently truncate a value the user was allowed to send.
    const qty = roundQty(input.qty);
    if (direction === MovementDirection.OUT && !opts.skipBalanceGuard) {
      const available = opts.available ?? (await this.valuation.availableQty(projectId, itemId));
      if (available.lessThan(qty)) {
        throw DomainException.conflict(ERROR_CODES.INSUFFICIENT_STOCK, {
          projectId,
          itemId,
          available: available.toString(),
          requested: qty.toString(),
        });
      }
    }

    try {
      return await this.prisma.db.movement.create({
        data: movementRow(type, direction, input, specific, userId, clientCommandId, null),
        select: { id: true },
      });
    } catch (error) {
      throw translate(error);
    }
  }

  /**
   * D-043: the MOVEMENTS and OPENING_BALANCES imports' bulk write, and a posted stock count's (D-243, with no job: it
   * holds its items only as long as it must). Each row is mapped by the pure
   * `entryFor` and built by `movementRow`, the very builder `insertMovement` uses, so an imported row
   * equals, column for column, what `create` writes for the same input (A4): `direction`,
   * `pricePending`, the per-type columns, `customFields`, `createdById` (the caller), and
   * `editWindowFrom` left NULL, and `importJobId` the job's (C24). Written with `createMany` in chunks of 500, with each row's id fixed
   * by the caller, so the ids the caller previewed are the ids written. Returns the rows written.
   *
   * PRECONDITION, which this method does not check: the caller holds the ledger lock of every ledger
   * the rows touch (`ValuationService.lockLedgers`, one call, before it validated them), and has
   * validated every row under that lock -- scope and project writable, item active on an inbound row,
   * tags, custom fields, and the parse with `movementInputByType` -- and has decided on its negative
   * positions. It takes no lock, checks nothing, writes no audit row and does not recompute: the
   * caller recomputes every touched ledger once afterwards (`recompute`, or `assertNoNewNegatives`
   * with the written ids), then writes its own audit row.
   */
  async insertImportedMovements(rows: readonly ImportedMovement[], importJobId: string | null): Promise<number> {
    const userId = requireUserId();
    let written = 0;
    for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
      const chunk = rows.slice(i, i + IMPORT_CHUNK);
      try {
        const result = await this.prisma.db.movement.createMany({
          data: chunk.map(({ id, entry }) => {
            const { direction, specific } = entryFor(entry);
            return { ...movementRow(entry.type, direction, entry.input, specific, userId, null, importJobId), id };
          }),
        });
        written += result.count;
      } catch (error) {
        throw translate(error);
      }
    }
    return written;
  }

  /**
   * The late price entry of HANDOVER section 7.3. Updating `unitPrice` and clearing
   * `pricePending` is the whole of the replay requirement, because `recompute` revalues
   * every movement from that receipt onward -- including issues already made at the
   * provisional average.
   *
   * `unitPrice` and `pricePending` are two of the five columns Task 3 granted UPDATE on;
   * the quantity and dates of a movement cannot be rewritten at all.
   */
  async setPrice(id: string, input: SetReceiptPriceInput) {
    // RLS hides other companies' rows, so a foreign id is NOT_FOUND, never FORBIDDEN.
    const target = await this.prisma.db.movement.findFirst({
      where: { id },
      select: { projectId: true, itemId: true },
    });
    if (!target) throw DomainException.notFound('movement');
    await this.projects.assertCanAccess(target.projectId);
    await this.projects.assertWritable(target.projectId);
    await this.assertMayEnterPrices(target.projectId);

    await this.valuation.lockLedger(target.projectId, target.itemId);
    // Read AFTER the lock. Two concurrent price entries on the same receipt would both
    // see it pending if this read came before, and the second would silently overwrite
    // the first's price and its replayed valuation.
    const before = await this.prisma.db.movement.findUniqueOrThrow({
      where: { id },
      select: { type: true, pricePending: true, unitPrice: true, voided: true },
    });
    // `voided` is part of the same condition, not a separate rule: a reversed receipt is not
    // waiting for a price. The replay omits it and the card's `pricePendingCount` does not count
    // it, so pricing one would write a price, clear the flag and audit a valuation change to a row
    // the ledger ignores -- a change no figure anywhere would reflect. M1 ships no void endpoint,
    // so no HTTP path reaches this; M2's voids are what make it reachable, and it is one condition
    // wide, so it is closed here rather than left for the reader who meets it as a bug (D-016's
    // argument, same shape).
    if (before.type !== MovementType.RECEIPT || !before.pricePending || before.voided) {
      throw DomainException.conflict(ERROR_CODES.PRICE_NOT_PENDING, { movementId: id });
    }

    const unitPrice = roundUnitCost(input.unitPrice);
    try {
      await this.prisma.db.movement.update({
        where: { id },
        data: { unitPrice: unitPrice.toString(), pricePending: false },
      });
    } catch (error) {
      throw translate(error);
    }
    // No negativeAt gate here: a price changes no quantity, so it cannot make a ledger
    // negative, and refusing the entry would leave an already-negative imported ledger
    // unpriceable as well as negative.
    await this.valuation.recompute(target.projectId, target.itemId, { movementIds: [id] });

    const movement = await this.read(id);
    await this.audit.record({
      action: 'MOVEMENT_PRICE_SET',
      entity: 'Movement',
      entityId: id,
      before: { unitPrice: money(before.unitPrice), pricePending: before.pricePending },
      after: { unitPrice: movement.unitPrice, pricePending: movement.pricePending, totalValue: movement.totalValue },
    });
    return movement;
  }

  /**
   * HANDOVER section 4: prices are the ACCOUNTANT's (and the managers') job, and a
   * STOREKEEPER may enter them only where the project says so -- the setting exists for
   * projects with no accountant. The route's @Roles has already refused every other role,
   * so this is the service-level half of the same rule ("the UI hiding a button is not
   * security"). Every role other than STOREKEEPER returns early, an unresolved (null) role
   * included -- the guard is what refuses those, not this method. Public for a correction's
   * RECEIPT replacement (O3, D-106): the one copy of the rule, for every price a user enters.
   */
  async assertMayEnterPrices(projectId: string): Promise<void> {
    const { role } = currentTenant();
    if (role !== Role.STOREKEEPER) return;
    const project = await this.prisma.db.project.findFirst({
      where: { id: projectId },
      select: { storekeeperCanEnterPrices: true },
    });
    if (!project) throw DomainException.notFound('project');
    if (!project.storekeeperCanEnterPrices) {
      throw new DomainException(ERROR_CODES.PRICE_NOT_ALLOWED, HttpStatus.FORBIDDEN, { projectId });
    }
  }

  /**
   * The same row for each of `ids`, for a caller that wrote several entries through `insertMovement` in one request (a
   * stock count's posting, D-243). Called after their ledgers are recomputed, so each row carries its stored valuation.
   */
  async auditCreatedAll(ids: readonly string[]): Promise<void> {
    const rows = await this.prisma.db.movement.findMany({ where: { id: { in: [...ids] } }, select: MOVEMENT_SELECT });
    for (const row of rows) await this.auditCreated(toResponse(row));
  }

  /** Read back after the replay, so the response carries the stored valuation, not a predicted one. */
  async read(id: string) {
    return toResponse(
      await this.prisma.db.movement.findUniqueOrThrow({ where: { id }, select: MOVEMENT_SELECT }),
    );
  }

  /**
   * A document as it was entered (D-240), for the replay of its `clientCommandId`: its lines in the order they were
   * sent. A line corrected since is the movement first recorded, as the replay of a single entry answers it, so the
   * replacement, which carries the document's id too, is left out.
   */
  async readDocument(id: string): Promise<MovementDocument> {
    const rows = await this.prisma.db.movement.findMany({
      where: { documentId: id, replacesMovementId: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: MOVEMENT_SELECT,
    });
    if (rows.length === 0) throw DomainException.notFound('movement');
    return { id, movements: rows.map(toResponse) };
  }
}

/** What a movement type adds to the shared fields, and the direction it moves in. */
export interface MovementEntry {
  direction: MovementDirectionValue;
  specific: TypeSpecific;
}

/** A correctable type with its input as `movementInputByType[type]` parses it. */
export type EntryInput =
  | { type: typeof MovementType.OPENING_BALANCE; input: CreateOpeningBalanceInput }
  | { type: typeof MovementType.RECEIPT; input: CreateReceiptInput }
  | { type: typeof MovementType.ISSUE; input: CreateIssueInput }
  | { type: typeof MovementType.RETURN_FROM_SITE; input: CreateReturnFromSiteInput }
  | { type: typeof MovementType.RETURN_TO_SUPPLIER; input: CreateReturnToSupplierInput }
  | { type: typeof MovementType.ADJUSTMENT; input: CreateAdjustmentInput };

/**
 * The columns and direction one entry type writes from its validated input. Pure, and the one
 * place each type's mapping lives, so a create and a correction's replacement of the same type
 * cannot store the same input differently.
 */
export function entryFor(e: EntryInput): MovementEntry {
  switch (e.type) {
    case MovementType.OPENING_BALANCE:
      // The entered cost is stored as `unitPrice`: `unitCost` is the replay's own column,
      // and the engine reads `unitPrice` as "the price entered on this inbound row".
      return {
        direction: directionFor(e.type),
        specific: { unitPrice: roundUnitCost(e.input.unitCost).toString(), pricePending: false },
      };
    case MovementType.RECEIPT:
      // Absent means price pending; '0' is a genuine free delivery (HANDOVER section 7.2).
      return {
        direction: directionFor(e.type),
        specific: {
          unitPrice: e.input.unitPrice === undefined ? null : roundUnitCost(e.input.unitPrice).toString(),
          pricePending: e.input.unitPrice === undefined,
          supplier: e.input.supplier ?? null,
          docNo: e.input.docNo ?? null,
          expiryDate: e.input.expiryDate === undefined ? null : new Date(`${e.input.expiryDate}T00:00:00Z`),
          customFields: e.input.customFields ?? Prisma.DbNull,
        },
      };
    case MovementType.ISSUE:
      return {
        direction: directionFor(e.type),
        specific: {
          block: e.input.block ?? null,
          floor: e.input.floor ?? null,
          apartment: e.input.apartment ?? null,
          element: e.input.element ?? null,
          supervisor: e.input.supervisor ?? null,
          customFields: e.input.customFields ?? Prisma.DbNull,
        },
      };
    case MovementType.RETURN_FROM_SITE:
      return {
        direction: directionFor(e.type),
        specific: {
          sourceMovementId: e.input.sourceMovementId ?? null,
          returnReason: e.input.returnReason,
          returnNote: e.input.returnNote ?? null,
        },
      };
    case MovementType.RETURN_TO_SUPPLIER:
      return {
        direction: directionFor(e.type),
        specific: {
          returnReason: e.input.returnReason,
          returnNote: e.input.returnNote ?? null,
          supplier: e.input.supplier ?? null,
          docNo: e.input.docNo ?? null,
        },
      };
    case MovementType.ADJUSTMENT:
      // ADJUSTMENT fixes no direction; it is the body's (D-010).
      return {
        direction: e.input.direction,
        specific: {
          reason: e.input.reason,
          unitPrice:
            e.input.direction === MovementDirection.IN && e.input.unitCost !== undefined
              ? roundUnitCost(e.input.unitCost).toString()
              : null,
          pricePending: false,
        },
      };
  }
}

/** A row of an import's bulk write (D-043): its id, fixed by the importer, and its validated entry. */
export interface ImportedMovement {
  id: string;
  entry: EntryInput;
}

/** D-043: `createMany` chunk size. */
const IMPORT_CHUNK = 500;

/**
 * The one shape a movement row is written in, by `insertMovement` and by `insertImportedMovements`,
 * so the two paths cannot store the same input differently (A4). The quantity is rounded here, at
 * the boundary, so the value stored, the value replayed and the value returned are one number.
 * `clientCommandId` is the offline command being applied, from the tenant context (D-044, B2): set
 * on every row the command writes, a multi-line transfer receive's TRANSFER_IN rows included.
 * `importJobId` is the import writing the row (C24), null for an entry made by hand; set once, never updated.
 */
function movementRow(
  type: MovementTypeValue,
  direction: MovementDirectionValue,
  input: MovementInput,
  specific: TypeSpecific,
  userId: string,
  clientCommandId: string | null | undefined,
  importJobId: string | null,
): Prisma.MovementUncheckedCreateInput {
  return tenantCreate<Prisma.MovementUncheckedCreateInput>({
    ...specific,
    clientCommandId: clientCommandId ?? null,
    importJobId,
    projectId: input.projectId,
    itemId: input.itemId,
    type,
    direction,
    qty: roundQty(input.qty).toString(),
    occurredAt: input.occurredAt,
    createdById: userId,
  });
}

/** The four fields every movement schema shares. */
export interface MovementInput {
  projectId: string;
  itemId: string;
  qty: string;
  occurredAt: Date;
}

/**
 * Task 3's movement CHECK constraints, which the Zod schemas already make unreachable over
 * HTTP (`positiveDecimalString` refuses qty <= 0, and no decimal schema accepts a sign).
 * Translated anyway: a CHECK violation reaches Prisma as a raw error with no code and no
 * meta, so if a schema ever drifts, an ordinary bad value would render as INTERNAL and a
 * 500 instead of a 422 the client can act on. `movements_unitCost_non_negative` is left
 * untranslated on purpose -- a negative computed cost means the replay engine is broken,
 * and a 500 is the honest answer to that.
 */
function translate(error: unknown): unknown {
  if (isCheckViolation(error, 'movements_qty_positive')) return fieldInvalid('qty');
  if (isCheckViolation(error, 'movements_unitPrice_non_negative')) return fieldInvalid('unitPrice');
  return error;
}
