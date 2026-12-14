import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  dayInZone,
  itemCardQuerySchema,
  stockBalanceQuerySchema,
  type ItemCardQuery,
  type StockBalanceQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { PrismaService } from '../prisma/prisma.service';
import { callerLocale } from '../reports/caller-locale';
import type { DeferredFile } from '../reports/pdf/after-commit';
import { PdfRenderer, asciiPart, exportFileName } from '../reports/pdf.renderer';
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
    private readonly audit: AuditService,
  ) {}

  /**
   * D-033: the item card as a PDF, with the card's query and the card's scope rule (D-031). Read in
   * the request transaction, rendered after it commits. Filename `item-card-<code>_<project>_<company-day>.pdf`
   * (C27, D-130), ASCII only. O7 (D-130): one ITEM_CARD_EXPORTED audit row, written after the card is read (a
   * refused card writes none) and before the render.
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
    const { from, to, projectId, projectName } = report.filters;
    await this.audit.record({
      action: 'ITEM_CARD_EXPORTED',
      entity: 'Item',
      entityId: itemId,
      after: { itemId, format: 'pdf', filters: { from, to, projectId } },
    });
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });
    const day = dayInZone(report.generatedAt, timezone);
    return this.pdf.prepare(report, exportFileName(`item-card-${asciiPart(itemCode, 'item')}`, projectName, projectId, day, 'pdf'));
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
