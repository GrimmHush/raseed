import { Controller, Get, Param, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ReportId, isCompanyWideReport, reportIdSchema, reportQuerySchemaFor, reportViewSchema, type ReportIdValue } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { SubscriptionExport } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EXPORT_THROTTLER, TenantRateLimit } from '../common/throttle/tenant-throttle';
import { renderExcel } from './excel.renderer';
import { PdfRenderer, exportFileName } from './pdf.renderer';
import type { DeferredFile } from './pdf/after-commit';
import { ReportsService } from './reports.service';
import type { ReportResult } from './report.types';
import type { AuditActionCode } from './report-labels';

/**
 * GET /reports/:id returns the JSON `ReportResult` (D-030). Open to every authenticated role at
 * the guard: who may run which report, over which projects, is D-031 and depends on the
 * `projectId` asked for, so the service decides. The JSON route is a read, open in READ_ONLY; the PDF
 * and Excel files are exports, refused then (D-049). O7 (D-130): each file export writes one
 * REPORT_EXPORTED audit row in the request transaction, after the report is read (a refused export
 * writes none) and before the render.
 */
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly pdf: PdfRenderer,
    private readonly audit: AuditService,
  ) {}

  /** O7 (D-130): the export's audit row, with the filters the report ran with and its row count. */
  private recordExport(result: ReportResult, format: 'pdf' | 'xlsx'): Promise<void> {
    const { from, to, projectId } = result.filters;
    return this.audit.record({
      action: 'REPORT_EXPORTED' satisfies AuditActionCode,
      entity: 'Report',
      entityId: result.id,
      after: { reportId: result.id, format, filters: { from, to, projectId }, rows: result.rows.length },
    });
  }

  /** C27 (D-130): `<report>_<project slug>_<company day>.<ext>`, ASCII only. */
  private async fileName(result: ReportResult, ext: 'pdf' | 'xlsx'): Promise<string> {
    const day = await this.reports.companyDay(result.generatedAt);
    return exportFileName(result.id.toLowerCase().replace(/_/g, '-'), result.filters.projectName, result.filters.projectId, day, ext);
  }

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
    await this.recordExport(result, 'pdf');
    // A company-wide report (the audit log, M3b-R7) prints no project in its header.
    return this.pdf.prepare({ ...result, companyWide: isCompanyWideReport(id) }, await this.fileName(result, 'pdf'));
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
    await this.recordExport(result, 'xlsx');
    const file = await renderExcel(result, { currency: await this.reports.companyCurrency() });
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${await this.fileName(result, 'xlsx')}"`,
      'Cache-Control': 'no-store',
    });
    return new StreamableFile(file);
  }

  @Get(':id')
  @AnyTenantRole()
  async json(@Param('id', new ZodValidationPipe(reportIdSchema)) id: ReportIdValue, @Query() raw: unknown): Promise<ReportResult> {
    // The query schema depends on the report (period reports require from/to), so it is chosen here.
    const query = new ZodValidationPipe(reportQuerySchemaFor(id)).transform(raw);
    const { only } = new ZodValidationPipe(reportViewSchema).transform(raw);
    const result = await this.reports.run(id, query, await this.reports.callerLocale());
    if (only !== 'quantities' || id !== ReportId.STOCK_ON_HAND) return result;
    const { totals: _totals, ...rest } = result;
    return { ...rest, columns: [], rows: result.rows.map(({ itemId, qty }) => ({ itemId: itemId ?? null, qty: qty ?? null })) };
  }
}
