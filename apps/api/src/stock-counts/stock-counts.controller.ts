import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import {
  addStockCountItemSchema,
  postStockCountSchema,
  Role,
  saveStockCountLinesSchema,
  startStockCountSchema,
  stockCountListQuerySchema,
  type AddStockCountItemInput,
  type PostStockCountInput,
  type SaveStockCountLinesInput,
  type StartStockCountInput,
  type StockCountListQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { renderExcel } from '../reports/excel.renderer';
import type { DeferredFile } from '../reports/pdf/after-commit';
import { PdfRenderer } from '../reports/pdf.renderer';
import { TenantTransactionTimeout } from '../tenancy/transaction-timeout.decorator';
import { POST_TX_TIMEOUT_MS, StockCountsService } from './stock-counts.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * M38 (D-243): counting a project's stock. The stores manager starts, reviews, posts and cancels; the storekeeper of the
 * project and the stores manager count; every role reads what its scope reaches, which the service decides.
 */
@Controller('stock-counts')
export class StockCountsController {
  constructor(
    private readonly counts: StockCountsService,
    private readonly pdf: PdfRenderer,
  ) {}

  @Post()
  @Roles(Role.STORES_MANAGER)
  start(@Body(new ZodValidationPipe(startStockCountSchema)) body: StartStockCountInput) {
    return this.counts.start(body);
  }

  @Get()
  @AnyTenantRole()
  list(@Query(new ZodValidationPipe(stockCountListQuerySchema)) query: StockCountListQuery) {
    return this.counts.list(query);
  }

  @Get(':id')
  @AnyTenantRole()
  detail(@Param('id', idParam) id: string) {
    return this.counts.detail(id);
  }

  /** The blank sheet, rendered after the commit like every PDF (D-033). */
  @Get(':id/sheet.pdf')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async sheetPdf(@Param('id', idParam) id: string): Promise<DeferredFile> {
    const { report, fileName } = await this.counts.sheet(id, 'pdf');
    return this.pdf.prepare(report, fileName);
  }

  @Get(':id/sheet.xlsx')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async sheetXlsx(@Param('id', idParam) id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { report, fileName } = await this.counts.sheet(id, 'xlsx');
    const file = await renderExcel(report);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  /** An item found on a shelf and not on the sheet. One already on it is answered as it is. */
  @Post(':id/items')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  addItem(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(addStockCountItemSchema)) body: AddStockCountItemInput) {
    return this.counts.addItem(id, body.itemId);
  }

  @Patch(':id/lines')
  @Roles(Role.STOREKEEPER, Role.STORES_MANAGER)
  saveLines(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(saveStockCountLinesSchema)) body: SaveStockCountLinesInput) {
    return this.counts.saveLines(id, body);
  }

  @Get(':id/review')
  @Roles(Role.STORES_MANAGER)
  review(@Param('id', idParam) id: string) {
    return this.counts.review(id);
  }

  @Post(':id/post')
  @Roles(Role.STORES_MANAGER)
  @HttpCode(200)
  @TenantTransactionTimeout(POST_TX_TIMEOUT_MS)
  post(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(postStockCountSchema)) body: PostStockCountInput) {
    return this.counts.post(id, body.reviewKey);
  }

  @Post(':id/cancel')
  @Roles(Role.STORES_MANAGER)
  @HttpCode(200)
  cancel(@Param('id', idParam) id: string) {
    return this.counts.cancel(id);
  }
}
