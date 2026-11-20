import { Controller, Get, Param, Query } from '@nestjs/common';
import { reportIdSchema, reportQuerySchemaFor, type ReportIdValue } from '@raseed/shared';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ReportsService } from './reports.service';
import type { ReportResult } from './report.types';

/**
 * GET /reports/:id returns the JSON `ReportResult` (D-030). Open to every authenticated role at
 * the guard: who may run which report, over which projects, is D-031 and depends on the
 * `projectId` asked for, so the service decides. A plain authenticated GET, so M6's READ_ONLY
 * guard will cover it.
 */
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get(':id')
  async json(@Param('id', new ZodValidationPipe(reportIdSchema)) id: ReportIdValue, @Query() raw: unknown): Promise<ReportResult> {
    // The query schema depends on the report (period reports require from/to), so it is chosen here.
    const query = new ZodValidationPipe(reportQuerySchemaFor(id)).transform(raw);
    return this.reports.run(id, query, await this.reports.callerLocale());
  }
}
