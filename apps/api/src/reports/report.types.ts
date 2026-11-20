import type { LocaleValue, ReportIdValue } from '@raseed/shared';

export type { ReportIdValue };

/** How a renderer formats a column's values (D-030). It formats only; it never computes. */
export type ReportColumnKind = 'text' | 'qty' | 'money' | 'percent' | 'date' | 'datetime' | 'int';

export interface ReportColumn {
  key: string;
  /** Already in the requesting user's language (report-labels.ts). */
  label: string;
  kind: ReportColumnKind;
}

/** A report's filters as applied, for the header "filters in words" (D-033). Days are company days. */
export interface ReportFilters {
  from: string | null;
  to: string | null;
  projectId: string | null;
  /** Null for every project (the consolidated view). */
  projectName: string | null;
}

/**
 * THE definition of a report, rendered unchanged by the screen, Excel and PDF (D-030).
 *
 * Every value crosses as a string: Decimals as their string form, dates as `YYYY-MM-DD` company
 * days. A row may carry keys that are not columns (ids, both item names, `rowKind`, `section`),
 * so a renderer can link or group without computing.
 */
export interface ReportResult {
  id: ReportIdValue;
  title: string;
  filters: ReportFilters;
  /** ISO instant; renderers show it in the company zone. */
  generatedAt: string;
  locale: LocaleValue;
  columns: ReportColumn[];
  rows: Record<string, string | null>[];
  totals?: Record<string, string>;
  /** True while a receipt in scope is price-pending, so values are provisional (D-032). */
  provisional: boolean;
  /** Sentences a renderer prints with the report, already in the user's language (plan vs actual: not period-based, D-032). */
  notes?: string[];
  /**
   * Reports rendered in more than one section (movers: FAST, SLOW). Each row names its section in
   * `row.section`; rows are already in section order.
   */
  sections?: { key: string; label: string }[];
}
