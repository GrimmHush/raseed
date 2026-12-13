import { Injectable } from '@nestjs/common';
import type { CurrencyValue } from '@raseed/shared';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { BrowserPool } from './pdf/browser-pool';
import { DeferredFile } from './pdf/after-commit';
import { isLandscape, renderReportHtml, type PrintableReport } from './pdf/report.template';

/**
 * D-033: a report (or the item card) as a PDF. `prepare` runs inside the request's transaction and
 * only reads the company's name and zone for the header and builds the HTML from the result it is
 * given; the Chromium render itself is deferred until after the commit (`DeferredFile`).
 */
@Injectable()
export class PdfRenderer {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pool: BrowserPool,
  ) {}

  async prepare(report: PrintableReport, filename: string): Promise<DeferredFile> {
    const company = await this.prisma.db.company.findFirstOrThrow({ select: { name: true, timezone: true, currency: true } });
    const html = renderReportHtml(report, { companyName: company.name, timezone: company.timezone, currency: company.currency as CurrencyValue });
    const landscape = isLandscape(report);
    // Read now: the render runs after the commit, outside the tenant context (M14-i, the per-company PDF slot).
    const { companyId } = currentTenant();
    return new DeferredFile(() => this.pool.render(html, { landscape, companyId }), {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    });
  }
}

/** An ASCII-only filename part (D-033): anything else is dropped, so a header never carries raw user text. */
export function asciiPart(value: string, fallback: string): string {
  const clean = value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || fallback;
}
