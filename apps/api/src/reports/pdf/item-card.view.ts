import { dayInZone, formatMoney, formatQty, type LocaleValue, type MovementTypeValue, type ReturnReasonValue } from '@raseed/shared';
import { localName, reportLabels } from '../report-labels';
import type { ReportColumn, ReportFilters } from '../report.types';
import type { PrintableReport } from './report.template';

type BalanceOut = { qty: string; avgCost: string; value: string };

/** The parts of `ItemCardService.card`'s answer the PDF prints. */
export interface CardForPrint {
  rows: {
    type: string;
    direction: string;
    projectId: string;
    qty: string;
    unitCost: string | null;
    totalValue: string | null;
    occurredAt: string;
    voided: boolean;
    inBalance: boolean;
    negative: boolean;
    pricePending: boolean;
    voidReason: string | null;
    reason: string | null;
    returnReason: ReturnReasonValue | null;
    returnNote: string | null;
    runningBalance: BalanceOut | null;
  }[];
  openingBalance: BalanceOut;
  balance: BalanceOut & { provisional: boolean };
}

export interface CardPrintInput {
  card: CardForPrint;
  item: { code: string; nameEn: string | null; nameAr: string | null; unit: string };
  filters: ReportFilters;
  /** Names of the projects the rows belong to; only read for the consolidated card. */
  projectNames: Map<string, string>;
  locale: LocaleValue;
  timezone: string;
  generatedAt: string;
}

/**
 * The item card (HANDOVER section 8.5) in the shape the PDF template prints, built from the card's
 * own answer: every quantity, value and running balance is the card's, unchanged; this only picks
 * columns, labels them and puts each quantity in the In or Out column by its direction, as the screen
 * does. The project column appears only on the consolidated card, where rows interleave projects.
 */
export function itemCardReport(input: CardPrintInput): PrintableReport {
  const { card, item, filters, locale } = input;
  const labels = reportLabels(locale).card;
  const consolidated = filters.projectId === null;
  const col = (key: keyof typeof labels.columns, kind: ReportColumn['kind']): ReportColumn => ({ key, label: labels.columns[key], kind });
  const columns: ReportColumn[] = [
    col('date', 'date'),
    ...(consolidated ? [col('project', 'text')] : []),
    col('type', 'text'),
    col('in', 'qty'),
    col('out', 'qty'),
    col('unitCost', 'money'),
    col('value', 'money'),
    col('runningQty', 'qty'),
    col('runningValue', 'money'),
    col('flags', 'text'),
  ];
  const separator = locale === 'ar' ? '، ' : ', ';
  const rows = card.rows.map((r) => {
    const flags = [
      r.voided ? labels.voided : null,
      !r.voided && !r.inBalance ? labels.notCounted : null,
      r.negative ? labels.negative : null,
      r.pricePending ? labels.pricePending : null,
      r.returnReason ? labels.returnReason[r.returnReason] : null,
      // User text, last: what the row's own words explain.
      r.voidReason ?? r.reason ?? r.returnNote,
    ].filter((f): f is string => f !== null);
    return {
      date: dayInZone(r.occurredAt, input.timezone),
      project: input.projectNames.get(r.projectId) ?? null,
      type: labels.types[r.type as MovementTypeValue] ?? r.type,
      in: r.direction === 'IN' ? r.qty : null,
      out: r.direction === 'OUT' ? r.qty : null,
      // No price entered yet is unknown, not zero, as on the screen.
      unitCost: r.pricePending ? null : r.unitCost,
      value: r.pricePending ? null : r.totalValue,
      runningQty: r.runningBalance?.qty ?? null,
      runningValue: r.runningBalance?.value ?? null,
      flags: flags.length ? flags.join(separator) : null,
    };
  });
  const name = localName(locale, item, item.code);
  return {
    title: labels.title,
    subtitle: `${item.code} · ${name} (${item.unit})`,
    filters,
    generatedAt: input.generatedAt,
    locale,
    columns,
    rows,
    // The closing balance of the window, the card's own figure.
    totals: { runningQty: card.balance.qty, runningValue: card.balance.value },
    totalLabel: labels.closing,
    provisional: card.balance.provisional,
    notes: [
      `${labels.opening}: ${formatQty(card.openingBalance.qty, locale)} ${item.unit} · ${formatMoney(card.openingBalance.value, locale)}`,
    ],
  };
}
