import { Injectable } from '@nestjs/common';
import {
  EditRequestStatus,
  ERROR_CODES,
  ImportKind,
  ImportUndoReason,
  MovementType,
  type ImportKindValue,
  type ImportUndoReasonDetail,
} from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { BUMP_VERSION } from '../common/errors/stale-write';
import { CorrectionsService, liveReturnsNaming } from '../movements/corrections.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant } from '../tenancy/tenant-context';
import { ledgerKey, ValuationService, type LedgerKey } from '../valuation/valuation.service';

/** The job an undo reverses, as `ImportsService.undo` read it under the job's row lock. */
export interface UndoJob {
  id: string;
  kind: ImportKindValue;
  projectId: string | null;
}

/** How an undo reversed the job's rows (the IMPORT_REVERSED audit row's `mode`, D-121). */
export type UndoMode = 'VOIDED' | 'DELETED' | 'DEACTIVATED';

export interface UndoResult {
  counts: Record<string, number>;
  mode: UndoMode;
}

/** The audit action a late price entry writes (`MovementsService.setPrice`); its `entityId` is the receipt. */
const PRICE_SET_ACTION = 'MOVEMENT_PRICE_SET';

/*
 * EDITED_SINCE (named by the comments below; the three reads are `("updatedAt" <> "createdAt") AS edited`): a tagged
 * row was edited by hand after the import wrote it when its `updatedAt` differs from its
 * `createdAt`. The import's `createMany` stamps both with one instant, and every edit path (Prisma's `@updatedAt`:
 * `ItemsService.update`, `AssetsService.update`, `PlansService.update`; no raw UPDATE touches these tables) moves
 * `updatedAt` only. Not `updatedAt > committedAt` (the ruling's wording): `committedAt` and the row stamps are not one
 * clock reading, and a measured row was stamped 6 ms after its job's `committedAt`, so the fresh import itself
 * read as edited.
 */

/** Orders the collected unsafe reasons stably, so the refusal's `reasons` list is the same on every run. */
const byCode = (a: ImportUndoReasonDetail, b: ImportUndoReasonDetail) => JSON.stringify(a).localeCompare(JSON.stringify(b));

/**
 * The per-kind half of an import undo (O1, C22-C24, D-121). `ImportsService.undo` holds the job's row lock and
 * has checked its status and window; this reverses what the job wrote, all or nothing:
 *
 * - MOVEMENTS and OPENING_BALANCES: a VOID per live tagged movement (`CorrectionsService.voidImported`), judged on
 *   the final ledgers (`assertNoNewNegatives`), under the ledger locks of every ledger the job wrote.
 * - ITEMS: the tagged items deleted, then the tagged categories left with no item; or, with `deactivateItems`,
 *   the tagged items deactivated (codes stay taken, C23).
 * - ASSETS: the tagged assets deleted (the DELETE grant of migration 20261215140100, RLS applies).
 * - PLAN_LINES: the tagged plan lines deleted.
 * A row the catalog kinds would delete that was edited by hand since the commit refuses (ITEM_EDITED, ASSET_EDITED,
 * PLAN_LINE_EDITED: `updatedAt`, which Prisma's `@updatedAt` sets on every edit path, differs from `createdAt`; see `EDITED_SINCE`).
 *
 * Every reason the undo is unsafe is collected, never only the first, and refused together as 409
 * IMPORT_UNDO_UNSAFE `{ id, reasons }`. The throw rolls the request transaction back, so a refusal writes
 * nothing, even where the ledger kinds wrote their VOIDs to find the stock reasons.
 *
 * Every row deleted or deactivated is filtered on `importJobId = job.id` AND `companyId` (C23): an undo never
 * touches a row made by hand. The tag is set once at insert and a trigger refuses any change to it.
 */
@Injectable()
export class ImportUndoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly valuation: ValuationService,
    private readonly corrections: CorrectionsService,
  ) {}

  /**
   * Whether any row carries the job's id. None means the job was committed before imports were tagged
   * (C24: not undoable, no backfill). A job whose rows were all removed by hand since (plan lines can be
   * deleted one by one) reads the same way.
   */
  async hasTaggedRows(job: UndoJob): Promise<boolean> {
    const db = this.prisma.db;
    const where = { companyId: currentTenant().companyId, importJobId: job.id };
    switch (job.kind) {
      case ImportKind.MOVEMENTS:
      case ImportKind.OPENING_BALANCES:
        return (await db.movement.findFirst({ where, select: { id: true } })) !== null;
      case ImportKind.ITEMS:
        return (
          (await db.item.findFirst({ where, select: { id: true } })) !== null ||
          (await db.category.findFirst({ where, select: { id: true } })) !== null
        );
      case ImportKind.ASSETS:
        return (await db.asset.findFirst({ where, select: { id: true } })) !== null;
      case ImportKind.PLAN_LINES:
        return (await db.planLine.findFirst({ where, select: { id: true } })) !== null;
    }
  }

  async undo(job: UndoJob, input: { reason: string; deactivateItems?: boolean }): Promise<UndoResult> {
    switch (job.kind) {
      case ImportKind.MOVEMENTS:
      case ImportKind.OPENING_BALANCES:
        return this.undoLedger(job, input.reason);
      case ImportKind.ITEMS:
        return this.undoItems(job, input.deactivateItems === true);
      case ImportKind.ASSETS:
        return this.undoAssets(job);
      case ImportKind.PLAN_LINES:
        return this.undoPlanLines(job);
    }
  }

  private unsafe(job: UndoJob, reasons: ImportUndoReasonDetail[], extra: Record<string, unknown> = {}): DomainException {
    return DomainException.conflict(ERROR_CODES.IMPORT_UNDO_UNSAFE, { id: job.id, reasons: [...reasons].sort(byCode), ...extra });
  }

  /** PROJECT_ARCHIVED as a reason, not a thrown refusal, so it is listed with the others. NOT_FOUND still throws. */
  private async archivedReason(projectId: string): Promise<ImportUndoReasonDetail[]> {
    try {
      await this.projects.assertWritable(projectId);
      return [];
    } catch (error) {
      if (error instanceof DomainException && error.code === ERROR_CODES.PROJECT_ARCHIVED) {
        return [{ code: ImportUndoReason.PROJECT_ARCHIVED, projectId }];
      }
      throw error;
    }
  }

  /**
   * MOVEMENTS and OPENING_BALANCES (C22). The ledgers the job wrote are read first (the tag and a movement's
   * project and item never change, so this read cannot go stale) and locked in ONE `lockLedgers` call;
   * everything decided on is read after it:
   *
   * - MOVEMENT_ALREADY_VOIDED: a tagged row voided or corrected since. Found by its flag and by the rows on top
   *   of it (a VOID's `voidsMovementId`, a replacement's `replacesMovementId`), which are untagged.
   * - MOVEMENT_HAS_DEPENDENTS: a live RETURN_FROM_SITE the job did not write names a tagged issue (D-019). A
   *   return the job wrote is voided with its issue.
   * - EDIT_REQUEST_PENDING: a PENDING request targets a tagged row.
   * - LATE_PRICE: a MOVEMENT_PRICE_SET audit row names a tagged receipt (a price entered since the import).
   * - PROJECT_ARCHIVED.
   * - INSUFFICIENT_STOCK: after the VOIDs are written, each ledger is judged on its own (`assertNoNewNegatives`,
   *   D-016), so every ledger left with a new negative position is named. A transfer out of the project since
   *   the import is one of these: its TRANSFER_OUT is what goes negative (Review Focus 3).
   */
  private async undoLedger(job: UndoJob, reason: string): Promise<UndoResult> {
    const db = this.prisma.db;
    const { companyId } = currentTenant();
    const mine = { companyId, importJobId: job.id };
    const reasons: ImportUndoReasonDetail[] = job.projectId === null ? [] : await this.archivedReason(job.projectId);

    const keys: LedgerKey[] = await db.movement.findMany({
      where: mine,
      select: { projectId: true, itemId: true },
      distinct: ['projectId', 'itemId'],
      orderBy: [{ projectId: 'asc' }, { itemId: 'asc' }],
    });
    await this.valuation.lockLedgers(keys);

    const rows = await db.movement.findMany({
      where: mine,
      select: { id: true, type: true, projectId: true, itemId: true, direction: true, qty: true, occurredAt: true, voided: true },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    const taggedIds = rows.map((r) => r.id);

    const reversed = new Set(rows.filter((r) => r.voided).map((r) => r.id));
    const onTop = await db.movement.findMany({
      where: { companyId, OR: [{ voidsMovementId: { in: taggedIds } }, { replacesMovementId: { in: taggedIds } }] },
      select: { voidsMovementId: true, replacesMovementId: true },
    });
    for (const m of onTop) {
      if (m.voidsMovementId !== null) reversed.add(m.voidsMovementId);
      if (m.replacesMovementId !== null) reversed.add(m.replacesMovementId);
    }
    for (const movementId of reversed) reasons.push({ code: ImportUndoReason.MOVEMENT_ALREADY_VOIDED, movementId });

    const issueIds = rows.filter((r) => r.type === MovementType.ISSUE).map((r) => r.id);
    // The job's own returns are voided with their issue, so they do not count (assertVoidableState's query).
    const dependents = await liveReturnsNaming(this.prisma, issueIds, new Set(taggedIds));
    for (const movementId of dependents.keys()) reasons.push({ code: ImportUndoReason.MOVEMENT_HAS_DEPENDENTS, movementId });

    const requests = await db.editRequest.findMany({
      where: { companyId, status: EditRequestStatus.PENDING, movementId: { in: taggedIds } },
      select: { movementId: true },
      distinct: ['movementId'],
    });
    for (const r of requests) reasons.push({ code: ImportUndoReason.EDIT_REQUEST_PENDING, movementId: r.movementId! });

    const receiptIds = rows.filter((r) => r.type === MovementType.RECEIPT).map((r) => r.id);
    if (receiptIds.length > 0) {
      const priced = await db.auditLog.findMany({
        where: { companyId, action: PRICE_SET_ACTION, entity: 'Movement', entityId: { in: receiptIds } },
        select: { entityId: true },
        distinct: ['entityId'],
      });
      for (const p of priced) reasons.push({ code: ImportUndoReason.LATE_PRICE, movementId: p.entityId! });
    }

    // The VOIDs are written even when a reason is already known, so the stock reasons are listed too; the
    // refusal below rolls them back.
    const live = rows.filter((r) => !reversed.has(r.id));
    const voidIds = await this.corrections.voidImported(job.id, live, reason);
    // Each ledger is judged with its own rows only: `voidImported` returns the VOID ids in target order.
    const perLedger = new Map<string, { insertedIds: string[]; voidedIds: string[] }>(
      keys.map((key) => [ledgerKey(key), { insertedIds: [], voidedIds: [] }]),
    );
    live.forEach((row, i) => {
      const own = perLedger.get(ledgerKey(row))!;
      own.voidedIds.push(row.id);
      own.insertedIds.push(voidIds[i]!);
    });
    for (const key of keys) {
      try {
        await this.valuation.assertNoNewNegatives({ keys: [key], ...perLedger.get(ledgerKey(key))!, replaces: [] });
      } catch (error) {
        if (!(error instanceof DomainException) || error.code !== ERROR_CODES.INSUFFICIENT_STOCK) throw error;
        reasons.push({ code: ImportUndoReason.INSUFFICIENT_STOCK, projectId: key.projectId, itemId: key.itemId });
      }
    }

    if (reasons.length > 0) throw this.unsafe(job, reasons);
    return { counts: { voided: voidIds.length }, mode: 'VOIDED' };
  }

  /**
   * ITEMS (C23). The tagged items are locked `FOR UPDATE` (in id order) before anything is read: that conflicts
   * with the ledger lock (`FOR NO KEY UPDATE`) and with the `FOR KEY SHARE` every row naming an item takes, so
   * nothing can start using an item between the check and the delete, and the refusal is ITEM_IN_USE, never a
   * foreign-key 500. In use = any movement (voided ones included: movements are never deleted and keep the item),
   * a balance row, a plan line, a project item setting, a transfer line or a stock count line. The tagged categories are locked next,
   * the same way, so no item can be put into one between the check and its delete.
   *
   * With `deactivate`, every tagged item is deactivated instead, in use or edited or not (deactivating discards no
   * edit), and nothing is deleted. Otherwise every reason is collected: ITEM_IN_USE, and ITEM_EDITED for an item
   * edited since the commit (`EDITED_SINCE`, read under the lock; deleting it would discard the edit).
   * Any reason refuses the whole undo; `canDeactivate: true` comes with an ITEM_IN_USE. With none, the items are
   * deleted, then every category the job created that no item uses any more (a hand-made item put in one since
   * keeps it).
   */
  private async undoItems(job: UndoJob, deactivate: boolean): Promise<UndoResult> {
    const db = this.prisma.db;
    const { companyId } = currentTenant();
    const mine = { companyId, importJobId: job.id };
    const items = await db.$queryRaw<{ id: string; code: string; edited: boolean }[]>`
      SELECT "id"::text AS id, "code", ("updatedAt" <> "createdAt") AS edited FROM "items"
      WHERE "companyId" = ${companyId}::uuid AND "importJobId" = ${job.id}::uuid
      ORDER BY "id" FOR UPDATE`;
    await db.$queryRaw`
      SELECT "id" FROM "categories"
      WHERE "companyId" = ${companyId}::uuid AND "importJobId" = ${job.id}::uuid
      ORDER BY "id" FOR UPDATE`;

    if (deactivate) {
      // O8 (D-128): a change to the items like any save, so an item form opened before the undo cannot reactivate them.
      const { count } = await db.item.updateMany({ where: mine, data: { active: false, ...BUMP_VERSION } });
      return { counts: { items: count }, mode: 'DEACTIVATED' };
    }

    const ids = items.map((i) => i.id);
    const used = new Set<string>();
    const where = { companyId, itemId: { in: ids } };
    const select = { itemId: true } as const;
    const distinct: ['itemId'] = ['itemId'];
    for (const found of [
      await db.movement.findMany({ where, select, distinct }),
      await db.itemBalance.findMany({ where, select, distinct }),
      await db.planLine.findMany({ where, select, distinct }),
      await db.projectItemSetting.findMany({ where, select, distinct }),
      await db.transferLine.findMany({ where, select, distinct }),
      await db.stockCountLine.findMany({ where, select, distinct }),
    ]) {
      for (const row of found) used.add(row.itemId);
    }
    const reasons: ImportUndoReasonDetail[] = [
      ...items.filter((i) => used.has(i.id)).map((i) => ({ code: ImportUndoReason.ITEM_IN_USE, itemCode: i.code })),
      ...items.filter((i) => i.edited).map((i) => ({ code: ImportUndoReason.ITEM_EDITED, itemCode: i.code })),
    ];
    if (reasons.length > 0) throw this.unsafe(job, reasons, used.size > 0 ? { canDeactivate: true } : {});

    const deletedItems = await db.item.deleteMany({ where: mine });
    const deletedCategories = await db.category.deleteMany({ where: { ...mine, items: { none: {} } } });
    return { counts: { items: deletedItems.count, categories: deletedCategories.count }, mode: 'DELETED' };
  }

  /**
   * ASSETS (C23). The tagged assets are locked `FOR UPDATE` first (an assignment's insert takes `FOR KEY SHARE`
   * on its asset, so none can start meanwhile). Every reason is collected: an asset ever assigned, open or
   * returned (ASSET_ASSIGNED: the assignment row keeps it), and an asset edited since the commit (ASSET_EDITED,
   * `EDITED_SINCE` read under the lock: deleting it would discard the edit). Otherwise they are deleted.
   */
  private async undoAssets(job: UndoJob): Promise<UndoResult> {
    const db = this.prisma.db;
    const { companyId } = currentTenant();
    const mine = { companyId, importJobId: job.id };
    const assets = await db.$queryRaw<{ id: string; edited: boolean }[]>`
      SELECT "id"::text AS id, ("updatedAt" <> "createdAt") AS edited FROM "assets"
      WHERE "companyId" = ${companyId}::uuid AND "importJobId" = ${job.id}::uuid
      ORDER BY "id" FOR UPDATE`;
    const assigned = await db.assetAssignment.findMany({
      where: { companyId, assetId: { in: assets.map((x) => x.id) } },
      select: { assetId: true },
      distinct: ['assetId'],
    });
    const reasons: ImportUndoReasonDetail[] = [
      ...assigned.map((x) => ({ code: ImportUndoReason.ASSET_ASSIGNED, assetId: x.assetId })),
      ...assets.filter((x) => x.edited).map((x) => ({ code: ImportUndoReason.ASSET_EDITED, assetId: x.id })),
    ];
    if (reasons.length > 0) throw this.unsafe(job, reasons);
    const { count } = await db.asset.deleteMany({ where: mine });
    return { counts: { assets: count }, mode: 'DELETED' };
  }

  /**
   * PLAN_LINES. The tagged lines are locked `FOR UPDATE` in id order (a concurrent `plannedQty` edit waits, then
   * finds them gone). Every reason is collected: PROJECT_ARCHIVED, and PLAN_LINE_EDITED for a line edited since
   * the commit (`EDITED_SINCE`, read under the lock: deleting it would discard the edit). Otherwise they
   * are deleted. Nothing references a plan line.
   */
  private async undoPlanLines(job: UndoJob): Promise<UndoResult> {
    const db = this.prisma.db;
    const { companyId } = currentTenant();
    const reasons = job.projectId === null ? [] : await this.archivedReason(job.projectId);
    const lines = await db.$queryRaw<{ id: string; edited: boolean }[]>`
      SELECT "id"::text AS id, ("updatedAt" <> "createdAt") AS edited FROM "plan_lines"
      WHERE "companyId" = ${companyId}::uuid AND "importJobId" = ${job.id}::uuid
      ORDER BY "id" FOR UPDATE`;
    for (const line of lines) {
      if (line.edited) reasons.push({ code: ImportUndoReason.PLAN_LINE_EDITED, planLineId: line.id });
    }
    if (reasons.length > 0) throw this.unsafe(job, reasons);
    const { count } = await db.planLine.deleteMany({ where: { companyId, importJobId: job.id } });
    return { counts: { planLines: count }, mode: 'DELETED' };
  }
}
