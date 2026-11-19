import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  cancelTransferSchema,
  dispatchTransferSchema,
  receiveTransferSchema,
  Role,
  transferDestinationsQuerySchema,
  transferListQuerySchema,
  type CancelTransferInput,
  type DispatchTransferInput,
  type ReceiveTransferInput,
  type TransferDestinationsQuery,
  type TransferListQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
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
  constructor(private readonly transfers: TransfersService) {}

  @Post()
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  dispatch(@Body(new ZodValidationPipe(dispatchTransferSchema)) body: DispatchTransferInput) {
    return this.transfers.dispatch(body);
  }

  @Get()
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
  detail(@Param('id', idParam) id: string) {
    return this.transfers.detail(id);
  }

  @Post(':id/receive')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  receive(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(receiveTransferSchema)) body: ReceiveTransferInput) {
    return this.transfers.receive(id, body);
  }

  @Post(':id/cancel')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER, Role.MANAGEMENT)
  cancel(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(cancelTransferSchema)) body: CancelTransferInput) {
    return this.transfers.cancel(id, body);
  }
}
