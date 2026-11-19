import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  createAdjustmentSchema,
  createReturnFromSiteSchema,
  createReturnToSupplierSchema,
  createIssueSchema,
  createOpeningBalanceSchema,
  createReceiptSchema,
  Role,
  setReceiptPriceSchema,
  type CreateAdjustmentInput,
  type CreateReturnFromSiteInput,
  type CreateReturnToSupplierInput,
  type CreateIssueInput,
  type CreateOpeningBalanceInput,
  type CreateReceiptInput,
  type SetReceiptPriceInput,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { MovementsService } from './movements.service';

const returnableQuery = new ZodValidationPipe(
  z.object({ projectId: z.string().uuid(), itemId: z.string().uuid() }),
);
const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * The three movement types M1 exposes, plus the late price entry (HANDOVER section 7.2).
 * There is no update or delete route: the ledger is append-only, and corrections are a
 * VOID plus a re-entry (section 7.4, M2).
 */
@Controller('movements')
export class MovementsController {
  constructor(private readonly movements: MovementsService) {}

  /** An opening balance states stock that arrived before the system did, so it is the manager's. */
  @Post('opening-balance')
  @Roles(Role.STORES_MANAGER)
  openingBalance(
    @Body(new ZodValidationPipe(createOpeningBalanceSchema)) body: CreateOpeningBalanceInput,
  ) {
    return this.movements.createOpeningBalance(body);
  }

  @Post('receipt')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  receipt(@Body(new ZodValidationPipe(createReceiptSchema)) body: CreateReceiptInput) {
    return this.movements.createReceipt(body);
  }

  @Post('issue')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  issue(@Body(new ZodValidationPipe(createIssueSchema)) body: CreateIssueInput) {
    return this.movements.createIssue(body);
  }

  @Post('return-from-site')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  returnFromSite(@Body(new ZodValidationPipe(createReturnFromSiteSchema)) body: CreateReturnFromSiteInput) {
    return this.movements.createReturnFromSite(body);
  }

  @Post('return-to-supplier')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  returnToSupplier(@Body(new ZodValidationPipe(createReturnToSupplierSchema)) body: CreateReturnToSupplierInput) {
    return this.movements.createReturnToSupplier(body);
  }

  /** A stock-count correction changes the ledger without a document, so it is the manager's. */
  @Post('adjustment')
  @Roles(Role.STORES_MANAGER)
  adjustment(@Body(new ZodValidationPipe(createAdjustmentSchema)) body: CreateAdjustmentInput) {
    return this.movements.createAdjustment(body);
  }

  @Get('returnable-issues')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  returnableIssues(@Query(returnableQuery) q: { projectId: string; itemId: string }) {
    return this.movements.returnableIssues(q.projectId, q.itemId);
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
}
