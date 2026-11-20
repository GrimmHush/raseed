import { Injectable } from '@nestjs/common';

/** D-030: the most rows one report request returns. */
export const REPORT_MAX_ROWS = 5_000;

/**
 * The report row cap as a provider, so a test lowers it (`jest.spyOn(limits, 'maxRows')`) instead
 * of arranging 5,000 rows. Production never overrides it.
 */
@Injectable()
export class ReportLimits {
  maxRows(): number {
    return REPORT_MAX_ROWS;
  }
}
