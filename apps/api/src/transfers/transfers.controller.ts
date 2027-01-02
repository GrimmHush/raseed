import { Body, Controller, Get, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  cancelTransferSchema,
  dispatchTransferSchema,
  receiveRestSchema,
  receiveTransferSchema,
  Role,
  SyncCommandType,
  transferDestinationsQuerySchema,
  transferListQuerySchema,
  type CancelTransferInput,
  type DispatchTransferInput,
  type ReceiveRestInput,
  type ReceiveTransferInput,
  type TransferDestinationsQuery,
  type TransferListQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SyncCommandLedger } from '../sync/sync-command-ledger.service';
import { TransfersService } from './transfers.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * HANDOVER section 7.5. The guard admits the roles section 4 names for each step; which transfer a
 * role may act on (the source for dispatch and cancel, the destination for receipt) is the
 * service's, because it depends on the transfer, which a guard cannot read. The reads are open to
 * every authenticated role and scoped in the service.
 */
@Controller('transfers')
export class TransfersController {
  constructor(
    private readonly transfers: TransfersService,
    private readonly ledger: SyncCommandLedger,
  ) {}

  /**
   * An optional `clientCommandId` makes the dispatch idempotent (D-126, C11): the ledger's lock comes before the
   * service's, and a replay of a recorded id answers 200 with the transfer re-read, the shape of the first answer.
   * The id used for another type (a RECEIPT) or by another user is 409 `SYNC_ID_CONFLICT`. Online-only: the type is
   * not an offline command type.
   */
  @Post()
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  async dispatch(
    @Body(new ZodValidationPipe(dispatchTransferSchema)) body: DispatchTransferInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { clientCommandId, ...input } = body;
    const { replayed, result } = await this.ledger.online(
      clientCommandId,
      'TRANSFER_DISPATCH',
      () => this.transfers.dispatch(input),
      (resultId) => this.transfers.detail(resultId),
    );
    if (replayed) res.status(HttpStatus.OK);
    return result;
  }

  @Get()
  @AnyTenantRole()
  list(@Query(new ZodValidationPipe(transferListQuerySchema)) query: TransferListQuery) {
    return this.transfers.list(query);
  }

  // Declared before ':id' so it is not read as a transfer id.
  @Get('destinations')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  destinations(@Query(new ZodValidationPipe(transferDestinationsQuerySchema)) query: TransferDestinationsQuery) {
    return this.transfers.destinations(query.fromProjectId);
  }

  @Get(':id')
  @AnyTenantRole()
  detail(@Param('id', idParam) id: string) {
    return this.transfers.detail(id);
  }

  /**
   * An optional `clientCommandId` makes the receipt idempotent (D-044, Task 1b, B1): the ledger's
   * lock comes before the transfer row lock, and a replay of a recorded id answers 200 with the
   * transfer re-read, in the same shape as the first answer. A recorded id that named another
   * transfer is 409 `SYNC_ID_CONFLICT` (Ruling T1b-b).
   */
  @Post(':id/receive')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  async receive(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(receiveTransferSchema)) body: ReceiveTransferInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { clientCommandId, ...input } = body;
    const { replayed, result } = await this.ledger.online(
      clientCommandId,
      SyncCommandType.TRANSFER_RECEIVE,
      () => this.transfers.receive(id, input),
      (resultId) => this.transfers.detail(resultId),
      // Ruling T1b-b: a recorded id names this transfer, or it is a conflict.
      id,
    );
    if (replayed) res.status(HttpStatus.OK);
    return result;
  }

  /** D-239: what arrived later of a short transfer. Idempotent as the receipt is; online only, like a dispatch. */
  @Post(':id/receive-rest')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  async receiveRest(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(receiveRestSchema)) body: ReceiveRestInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { clientCommandId, ...input } = body;
    const { replayed, result } = await this.ledger.online(
      clientCommandId,
      'TRANSFER_RECEIVE_REST',
      () => this.transfers.receiveRest(id, input),
      (resultId) => this.transfers.detail(resultId),
      id,
    );
    if (replayed) res.status(HttpStatus.OK);
    return result;
  }

  @Post(':id/cancel')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER, Role.MANAGEMENT)
  cancel(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(cancelTransferSchema)) body: CancelTransferInput) {
    return this.transfers.cancel(id, body);
  }
}
