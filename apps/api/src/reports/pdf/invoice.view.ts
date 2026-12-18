import { dayInZone, formatInvoiceNumber, type InvoiceKindValue, type InvoiceStatusValue, type LocaleValue, type PaymentMethodValue } from '@raseed/shared';
import { reportLabels } from '../report-labels';
import type { PrintableReport } from './report.template';

/** The invoice row as stored; `effect` is the loose JSON the quote wrote, read defensively. */
export interface InvoiceForPrint {
  number: number;
  kind: InvoiceKindValue;
  status: InvoiceStatusValue;
  amountKes: number;
  effect: unknown;
  createdAt: Date;
  /**
   * For a PAID SUBSCRIPTION, the period the payment applied (its SUBSCRIPTION_RENEWED audit row, `after.periodStartsAt`
   * and `after.periodEndsAt`); null otherwise, or when no such row is found.
   */
  appliedPeriod: { startsAt: string | null; endsAt: string | null } | null;
}

export interface CompanyForPrint {
  timezone: string;
}

/** The payment that paid the invoice (the one its INVOICE_PAID audit row names); null while it is unpaid. */
export interface PaymentForPrint {
  method: PaymentMethodValue;
  providerRef: string | null;
  paidAt: Date;
}

/** An ISO instant from loose JSON, or null: a missing or malformed field prints no day instead of failing. */
function instant(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

function field(source: unknown, key: string): unknown {
  return typeof source === 'object' && source !== null ? (source as Record<string, unknown>)[key] : undefined;
}

/**
 * `KES 10,000` / `10,000 شلن كيني`: the stored whole shillings (`amountKes` is an Int column), with Western digits and
 * thousands separators in both languages (HANDOVER section 12), in the web's `billing:kes` wording (T16 minor).
 * Formatted from the integer's digits; no arithmetic on it. In Arabic the figure is isolated left to right.
 */
function kes(amountKes: number, wording: string, locale: LocaleValue): string {
  const figure = String(amountKes).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return wording.replace('{amount}', () => (locale === 'ar' ? `\u2066${figure}\u2069` : figure));
}

/**
 * C20 (D-131): an invoice in the shape the PDF template prints, one "detail, value" row per fact: the invoice number
 * (`formatInvoiceNumber`), what it is for, the day it was issued, the period, the amount in KES, the status, and for a
 * paid invoice the payment's method, reference and day. The company's name is the template's header (`prepare`).
 *
 * The period: for a PAID SUBSCRIPTION the one its payment applied (`appliedPeriod`), which can differ from the quote
 * (D-050: the start is recomputed at payment); otherwise the one `effect` quoted, labelled "(quoted)". An upgrade or an
 * add-on quotes only an end ("until ..."); a kind that quotes none (a setup fee) prints no period. Days are company days.
 * Every amount is in KES (`currency`), whatever currency the company keeps its stock in.
 */
export function invoiceReport(
  invoice: InvoiceForPrint,
  company: CompanyForPrint,
  payment: PaymentForPrint | null,
  locale: LocaleValue,
  generatedAt: string = new Date().toISOString(),
): PrintableReport {
  const labels = reportLabels(locale).invoice;
  const day = (iso: string | null) => (iso === null ? null : dayInZone(iso, company.timezone));
  // A day inside an Arabic sentence is isolated left to right (U+2066 ... U+2069), as the template's `ltr` does for a
  // cell that is only a figure: unisolated, the bidi algorithm prints "2027-01-17" as "17-01-2027" after an Arabic word.
  const inLine = (d: string) => (locale === 'ar' ? `\u2066${d}\u2069` : d);

  const applied = invoice.status === 'PAID' && invoice.kind === 'SUBSCRIPTION' ? invoice.appliedPeriod : null;
  const start = day(applied ? applied.startsAt : instant(field(invoice.effect, 'periodStartsAt')));
  const end = day(applied ? applied.endsAt : instant(field(invoice.effect, 'periodEndsAt')));
  let period: string | null = null;
  if (end !== null) {
    period =
      start === null
        ? labels.periodUntil.replace('{end}', () => inLine(end))
        : labels.periodTo.replace('{start}', () => inLine(start)).replace('{end}', () => inLine(end));
    if (!applied) period = `${period} ${labels.quoted}`;
  }

  const row = (key: string, label: string, value: string | null) => ({ key, field: label, value });
  const rows = [
    row('number', labels.number, formatInvoiceNumber(invoice.number)),
    row('kind', labels.kind, labels.kinds[invoice.kind] ?? invoice.kind),
    row('issued', labels.issued, day(invoice.createdAt.toISOString())),
    row('period', labels.period, period),
    row('amount', labels.amount, kes(invoice.amountKes, labels.amountKes, locale)),
    row('status', labels.status, labels.statuses[invoice.status] ?? invoice.status),
    ...(payment
      ? [
          row('method', labels.method, labels.methods[payment.method] ?? payment.method),
          row('reference', labels.reference, payment.providerRef),
          row('paidOn', labels.paidOn, day(payment.paidAt.toISOString())),
        ]
      : []),
  ];

  return {
    title: labels.title,
    subtitle: formatInvoiceNumber(invoice.number),
    filters: { from: null, to: null, projectId: null, projectName: null },
    generatedAt,
    locale,
    columns: [
      { key: 'field', label: labels.field, kind: 'text' },
      { key: 'value', label: labels.value, kind: 'text' },
    ],
    rows,
    notes: [labels.issuedBy, labels.vatNote],
    provisional: false,
    // Company-wide: the header names no project. KES: an invoice's currency, not the company's.
    companyWide: true,
    currency: 'KES',
  };
}
