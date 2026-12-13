import { Controller, Get, Param, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { isCompanyWideReport, reportIdSchema, reportQuerySchemaFor, type ReportIdValue } from '@raseed/shared';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { renderExcel } from './excel.renderer';
import { PdfRenderer } from './pdf.renderer';
import type { DeferredFile } from './pdf/after-commit';
import { ReportsService } from './reports.service';
import type { ReportResult } from './report.types';

/**
 * GET /reports/:id returns the JSON `ReportResult` (D-030). Open to every authenticated role at
 * the guard: who may run which report, over which projects, is D-031 and depends on the
 * `projectId` asked for, so the service decides. The JSON route is a read, open in READ_ONLY; the PDF
 * and Excel files are exports, refused then (D-049).
 */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly pdf: PdfRenderer,
  ) {}

  /**
   * D-033: the same report as a PDF, printed by Chromium from the same `ReportResult`. Declared before
   * `:id`, like `.xlsx`; the same `run`, so the same roles and 403s. The report is read inside the
   * request transaction and rendered after it commits (`DeferredFile`).
   */
  @Get(':id.pdf')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async pdfFile(
    @Param('id', new ZodValidationPipe(reportIdSchema)) id: ReportIdValue,
    @Query() raw: unknown,
  ): Promise<DeferredFile> {
    const query = new ZodValidationPipe(reportQuerySchemaFor(id)).transform(raw);
    const result = await this.reports.run(id, query, await this.reports.callerLocale());
    const day = await this.reports.companyDay(result.generatedAt);
    // A company-wide report (the audit log, M3b-R7) prints no project in its header.
    return this.pdf.prepare({ ...result, companyWide: isCompanyWideReport(id) }, `${id.toLowerCase().replace(/_/g, '-')}-${day}.pdf`);
  }

  /**
   * D-033: the same report as an Excel workbook. Declared before `:id` so the `.xlsx` suffix is never
   * swallowed as part of an id; it goes through the same `run`, so scope and 403 are the JSON route's.
   */
  @Get(':id.xlsx')
  @AnyTenantRole()
  @SubscriptionExport()
  @TenantRateLimit(EXPORT_THROTTLER)
  async xlsx(
    @Param('id', new ZodValidationPipe(reportIdSchema)) id: ReportIdValue,
    @Query() raw: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const query = new ZodValidationPipe(reportQuerySchemaFor(id)).transform(raw);
    const result = await this.reports.run(id, query, await this.reports.callerLocale());
    const file = await renderExcel(result, { currency: await this.reports.companyCurrency() });
    const day = await this.reports.companyDay(result.generatedAt);
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${id.toLowerCase().replace(/_/g, '-')}-${day}.xlsx"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  @Get(':id')
  @AnyTenantRole()
  async json(@Param('id', new ZodValidationPipe(reportIdSchema)) id: ReportIdValue, @Query() raw: unknown): Promise<ReportResult> {
    // The query schema depends on the report (period reports require from/to), so it is chosen here.
    const query = new ZodValidationPipe(reportQuerySchemaFor(id)).transform(raw);
    return this.reports.run(id, query, await this.reports.callerLocale());
  }
}
