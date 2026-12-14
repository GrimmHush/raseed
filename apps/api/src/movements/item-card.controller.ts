import { Controller, Get, Param, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import {
  dayInZone,
  itemCardQuerySchema,
  type CurrencyValue,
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
import { renderExcel } from '../reports/excel.renderer';
import type { DeferredFile } from '../reports/pdf/after-commit';
import type { PrintableReport } from '../reports/pdf/report.template';
import { PdfRenderer, asciiPart, exportFileName } from '../reports/pdf.renderer';
import { ReportLimits } from '../reports/report-limits';
import { ItemCardService } from './item-card.service';
import type { AuditActionCode } from '../reports/report-labels';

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
    const { report, fileName } = await this.exported(itemId, query, 'pdf');
    return this.pdf.prepare(report, fileName);
  }

  /**
   * C28 (D-131): the same card as an Excel workbook, from the same `printable` (so the same scope, 403s, row cap and
   * figures) through the report workbook renderer. One ITEM_CARD_EXPORTED row with format `xlsx` (O7). Filename as the
   * PDF's, `.xlsx`.
   */
  @Get('items/:itemId/card.xlsx')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async itemCardXlsx(
    @Param('itemId', idParam) itemId: string,
    @Query(new ZodValidationPipe(itemCardQuerySchema)) query: ItemCardQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { report, fileName, currency } = await this.exported(itemId, query, 'xlsx');
    const file = await renderExcel(report, { currency });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  /** The printable card, its ITEM_CARD_EXPORTED row (after the read, so a refused card writes none) and its filename. */
  private async exported(
    itemId: string,
    query: ItemCardQuery,
    format: 'pdf' | 'xlsx',
  ): Promise<{ report: PrintableReport; fileName: string; currency: CurrencyValue }> {
    const { report, itemCode } = await this.card.printable(itemId, query, await callerLocale(this.prisma), this.limits.maxRows());
    const { from, to, projectId, projectName } = report.filters;
    await this.audit.record({
      action: 'ITEM_CARD_EXPORTED' satisfies AuditActionCode,
      entity: 'Item',
      entityId: itemId,
      after: { itemId, format, filters: { from, to, projectId } },
    });
    const { timezone, currency } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true, currency: true } });
    const day = dayInZone(report.generatedAt, timezone);
    const fileName = exportFileName(`item-card-${asciiPart(itemCode, 'item')}`, projectName, projectId, day, format);
    return { report, fileName, currency: currency as CurrencyValue };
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
