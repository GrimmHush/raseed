import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  dayInZone,
  itemCardQuerySchema,
  stockBalanceQuerySchema,
  type ItemCardQuery,
  type StockBalanceQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { PrismaService } from '../prisma/prisma.service';
import { callerLocale } from '../reports/caller-locale';
import type { DeferredFile } from '../reports/pdf/after-commit';
import { PdfRenderer, asciiPart } from '../reports/pdf.renderer';
import { ReportLimits } from '../reports/report-limits';
import { ItemCardService } from './item-card.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * Open to every authenticated role: what a role may see is decided in the service, because it
 * depends on the `projectId` asked for (HANDOVER section 4), which a guard cannot read.
 */
@Controller()
export class ItemCardController {
  constructor(
    private readonly card: ItemCardService,
    private readonly pdf: PdfRenderer,
    private readonly limits: ReportLimits,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * D-033: the item card as a PDF, with the card's query and the card's scope rule (D-031). Read in
   * the request transaction, rendered after it commits. Filename `item-card-<code>-<company-day>.pdf`,
   * ASCII only.
   */
  @Get('items/:itemId/card.pdf')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async itemCardPdf(
    @Param('itemId', idParam) itemId: string,
    @Query(new ZodValidationPipe(itemCardQuerySchema)) query: ItemCardQuery,
  ): Promise<DeferredFile> {
    const { report, itemCode } = await this.card.printable(itemId, query, await callerLocale(this.prisma), this.limits.maxRows());
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    return this.pdf.prepare(report, `item-card-${asciiPart(itemCode, 'item')}-${dayInZone(report.generatedAt, timezone)}.pdf`);
  }

  @Get('items/:itemId/card')
  @AnyTenantRole()
  itemCard(
    @Param('itemId', idParam) itemId: string,
    @Query(new ZodValidationPipe(itemCardQuerySchema)) query: ItemCardQuery,
  ) {
    return this.card.card(itemId, query);
  }

  @Get('stock/balance')
  @AnyTenantRole()
  stockBalance(@Query(new ZodValidationPipe(stockBalanceQuerySchema)) query: StockBalanceQuery) {
    return this.card.balance(query);
  }
}
