import { Body, Controller, Get, HttpStatus, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  createAdjustmentSchema,
  createReturnFromSiteSchema,
  createReturnToSupplierSchema,
  createIssueLinesSchema,
  createIssueSchema,
  createOpeningBalanceSchema,
  createReceiptLinesSchema,
  createReceiptSchema,
  recordId,
  RETURNABLE_ISSUE_READERS,
  Role,
  SyncCommandType,
  setReceiptPriceSchema,
  type SyncCommandTypeValue,
  correctMovementSchema,
  voidMovementSchema,
  type CorrectMovementInput,
  type VoidMovementInput,
  type CreateAdjustmentInput,
  type CreateReturnFromSiteInput,
  type CreateReturnToSupplierInput,
  type CreateIssueInput,
  type CreateIssueLinesInput,
  type CreateOpeningBalanceInput,
  type CreateReceiptInput,
  type CreateReceiptLinesInput,
  type SetReceiptPriceInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SyncCommandLedger } from '../sync/sync-command-ledger.service';
import { CorrectionsService } from './corrections.service';
import { MovementsService, type MovementDocument } from './movements.service';
import { movementListQuerySchema, type MovementListQuery } from './movement-list.query';
import { MovementListService } from './movement-list.service';

const returnableQuery = new ZodValidationPipe(
  z.object({ projectId: z.string().uuid(), itemId: z.string().uuid() }),
);
const suppliersQuery = new ZodValidationPipe(z.object({ projectId: z.string().uuid() }));
const idParam = new ZodValidationPipe(recordId);

type Movement = Awaited<ReturnType<MovementsService['read']>>;

/**
 * The three movement types M1 exposes, plus the late price entry (HANDOVER section 7.2).
 * There is no update or delete route: the ledger is append-only, and corrections are a
 * VOID plus a re-entry (section 7.4, M2).
 */
@Controller('movements')
export class MovementsController {
  constructor(
    private readonly movements: MovementsService,
    private readonly corrections: CorrectionsService,
    private readonly ledger: SyncCommandLedger,
    private readonly movementList: MovementListService,
  ) {}

  /**
   * One movement entry with its optional `clientCommandId` (D-044, Task 1b, B1). The id goes to the
   * ledger, never to the service, which reads it only from the tenant context. A first call answers
   * 201 with the movement; a replay of a recorded id answers 200 with the original movement, re-read
   * by id, in the same shape.
   */
  private entered<I extends { clientCommandId?: string | undefined }>(
    type: SyncCommandTypeValue,
    body: I,
    res: Response,
    create: (input: Omit<I, 'clientCommandId'>) => Promise<Movement>,
  ): Promise<Movement> {
    return this.enteredAs(type, body, res, create, (id) => this.movements.read(id));
  }

  /** `entered`, with the re-read that gives a replay the shape of the first answer: a movement, or a document (D-240). */
  private async enteredAs<I extends { clientCommandId?: string | undefined }, T extends { id: string }>(
    type: SyncCommandTypeValue,
    body: I,
    res: Response,
    create: (input: Omit<I, 'clientCommandId'>) => Promise<T>,
    reread: (id: string) => Promise<T>,
  ): Promise<T> {
    const { clientCommandId, ...input } = body;
    const { replayed, result } = await this.ledger.online(clientCommandId, type, () => create(input), reread);
    if (replayed) res.status(HttpStatus.OK);
    return result;
  }

  /** An opening balance states stock that arrived before the system did, so it is the manager's. */
  @Post('opening-balance')
  @Roles(Role.STORES_MANAGER)
  openingBalance(
    @Body(new ZodValidationPipe(createOpeningBalanceSchema)) body: CreateOpeningBalanceInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.entered(SyncCommandType.OPENING_BALANCE, body, res, (input) => this.movements.createOpeningBalance(input));
  }

  @Post('receipt')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  receipt(@Body(new ZodValidationPipe(createReceiptSchema)) body: CreateReceiptInput, @Res({ passthrough: true }) res: Response) {
    return this.entered(SyncCommandType.RECEIPT, body, res, (input) => this.movements.createReceipt(input));
  }

  @Post('issue')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  issue(@Body(new ZodValidationPipe(createIssueSchema)) body: CreateIssueInput, @Res({ passthrough: true }) res: Response) {
    return this.entered(SyncCommandType.ISSUE, body, res, (input) => this.movements.createIssue(input));
  }

  /** Several items on one delivery (D-240): all recorded, or none. The same roles as a single receipt. */
  @Post('receipts')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  receipts(
    @Body(new ZodValidationPipe(createReceiptLinesSchema)) body: CreateReceiptLinesInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MovementDocument> {
    return this.enteredAs(
      SyncCommandType.RECEIPT_LINES,
      body,
      res,
      (input) => this.movements.createReceiptLines(input),
      (id) => this.movements.readDocument(id),
    );
  }

  /** Several items to one place (D-240): all recorded, or none. The same roles as a single issue. */
  @Post('issues')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  issues(
    @Body(new ZodValidationPipe(createIssueLinesSchema)) body: CreateIssueLinesInput,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MovementDocument> {
    return this.enteredAs(
      SyncCommandType.ISSUE_LINES,
      body,
      res,
      (input) => this.movements.createIssueLines(input),
      (id) => this.movements.readDocument(id),
    );
  }

  @Post('return-from-site')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  returnFromSite(
    @Body(new ZodValidationPipe(createReturnFromSiteSchema)) body: CreateReturnFromSiteInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.entered(SyncCommandType.RETURN_FROM_SITE, body, res, (input) => this.movements.createReturnFromSite(input));
  }

  @Post('return-to-supplier')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  returnToSupplier(
    @Body(new ZodValidationPipe(createReturnToSupplierSchema)) body: CreateReturnToSupplierInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.entered(SyncCommandType.RETURN_TO_SUPPLIER, body, res, (input) => this.movements.createReturnToSupplier(input));
  }

  /** A stock-count correction changes the ledger without a document, so it is the manager's. */
  @Post('adjustment')
  @Roles(Role.STORES_MANAGER)
  adjustment(@Body(new ZodValidationPipe(createAdjustmentSchema)) body: CreateAdjustmentInput, @Res({ passthrough: true }) res: Response) {
    return this.entered(SyncCommandType.ADJUSTMENT, body, res, (input) => this.movements.createAdjustment(input));
  }

  /**
   * Every movement in the caller's scope, newest first (M38, D-241). Open to every role: the scope is decided in the
   * service, as the item card's is.
   */
  @Get()
  @AnyTenantRole()
  list(@Query(new ZodValidationPipe(movementListQuerySchema)) query: MovementListQuery) {
    return this.movementList.list(query);
  }

  @Get('returnable-issues')
  @Roles(...RETURNABLE_ISSUE_READERS)
  returnableIssues(@Query(returnableQuery) q: { projectId: string; itemId: string }) {
    return this.movements.returnableIssues(q.projectId, q.itemId);
  }

  /** M38 (D-242): supplier names already used in the project, for the entry screen to suggest. */
  @Get('suppliers')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  async suppliers(@Query(suppliersQuery) q: { projectId: string }) {
    return { suppliers: await this.movements.suppliers(q.projectId) };
  }

  /**
   * STOREKEEPER is allowed through the guard and refused in the service unless the
   * project's `storekeeperCanEnterPrices` is set (HANDOVER section 4): a guard cannot
   * read a per-project setting, and the role list is not the whole rule.
   */
  @Patch(':id/price')
  @Roles(Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT, Role.STOREKEEPER)
  setPrice(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(setReceiptPriceSchema)) body: SetReceiptPriceInput,
  ) {
    return this.movements.setPrice(id, body);
  }

  /**
   * Section 7.4: the creator within 24h of entry, or a stores manager or MANAGEMENT directly.
   * The guard admits the three roles; who may void WHICH row is `actionsFor`, in the service.
   */
  @Post(':id/void')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER, Role.MANAGEMENT)
  async voidMovement(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(voidMovementSchema)) body: VoidMovementInput,
  ) {
    const { voidMovementId } = await this.corrections.voidMovement(id, body.reason);
    return { void: await this.movements.read(voidMovementId) };
  }

  /**
   * MANAGEMENT voids directly but does not correct (ruling R3): a correction enters a
   * replacement movement, and M1 gives MANAGEMENT no movement-entry route.
   */
  @Post(':id/correct')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  async correctMovement(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(correctMovementSchema)) body: CorrectMovementInput,
  ) {
    const created = await this.corrections.correctMovement(id, body.reason, body.replacement);
    return {
      void: await this.movements.read(created.voidMovementId),
      replacement: await this.movements.read(created.replacementMovementId),
    };
  }
}
