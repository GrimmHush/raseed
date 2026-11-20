import { Module } from '@nestjs/common';
import { PdfRenderer } from '../pdf.renderer';
import { ReportLimits } from '../report-limits';
import { BrowserLauncher, BrowserPool, PdfLimits } from './browser-pool';

/**
 * PDF exports (D-033): the one Chromium of the process and the renderer. Also the home of
 * `ReportLimits`, so the reports and the item card PDF share one row cap instance.
 */
@Module({
  providers: [BrowserLauncher, PdfLimits, BrowserPool, PdfRenderer, ReportLimits],
  exports: [PdfRenderer, BrowserPool, ReportLimits],
})
export class PdfModule {}
