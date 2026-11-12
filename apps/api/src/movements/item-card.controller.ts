import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  itemCardQuerySchema,
  stockBalanceQuerySchema,
  type ItemCardQuery,
  type StockBalanceQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ItemCardService } from './item-card.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * Open to every authenticated role: what a role may see is decided in the service, because it
 * depends on the `projectId` asked for (HANDOVER section 4), which a guard cannot read.
 */
@Controller()
export class ItemCardController {
  constructor(private readonly card: ItemCardService) {}

  @Get('items/:itemId/card')
  itemCard(
    @Param('itemId', idParam) itemId: string,
    @Query(new ZodValidationPipe(itemCardQuerySchema)) query: ItemCardQuery,
  ) {
    return this.card.card(itemId, query);
  }

  @Get('stock/balance')
  stockBalance(@Query(new ZodValidationPipe(stockBalanceQuerySchema)) query: StockBalanceQuery) {
    return this.card.balance(query);
  }
}
