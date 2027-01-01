import type { LocaleValue } from '@raseed/shared';
import type { PrintableReport } from '../reports/pdf/report.template';
import { localName, reportLabels } from '../reports/report-labels';

export interface SheetItem {
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
}

/**
 * The blank sheet to count on (D-243): every item of the count with an empty column to write in. No book quantity and no
 * figure already entered, so that the stock is counted and not copied.
 */
export function stockCountSheet(input: {
  items: readonly SheetItem[];
  project: { id: string; name: string };
  note: string | null;
  locale: LocaleValue;
  generatedAt: string;
}): PrintableReport {
  const { columns, words } = reportLabels(input.locale);
  return {
    title: words.countSheet,
    ...(input.note ? { subtitle: input.note } : {}),
    filters: { from: null, to: null, projectId: input.project.id, projectName: input.project.name },
    generatedAt: input.generatedAt,
    locale: input.locale,
    columns: [
      { key: 'code', label: columns.code, kind: 'text' },
      { key: 'name', label: columns.name, kind: 'text' },
      { key: 'unit', label: columns.unit, kind: 'text' },
      { key: 'counted', label: columns.counted, kind: 'qty' },
    ],
    rows: input.items.map((i) => ({ code: i.code, name: localName(input.locale, i, i.code), unit: i.unit, counted: null })),
    provisional: false,
  };
}
