import { dayInZone, noteReference, ownField, type FieldDefinitionDto, type LocaleValue, type TransferStatusValue } from '@raseed/shared';
import { isolated, isolatedLtr, isolatedRtl, type PrintableReport } from '../reports/pdf/report.template';
import { localName, reportLabels } from '../reports/report-labels';
import type { ReportColumn } from '../reports/report.types';

/** One item on a note, whichever kind it is. */
export interface NoteLine {
  item: { code: string; nameEn: string | null; nameAr: string | null; unit: string };
  qty: string;
}

export interface MovementNoteLine extends NoteLine {
  occurredAt: string;
  supplier: string | null;
  docNo: string | null;
  block: string | null;
  floor: string | null;
  apartment: string | null;
  element: string | null;
  supervisor: string | null;
  customFields: unknown;
}

interface NoteBase {
  /** The movement's, document's or transfer's id: its first eight characters are printed as the reference. */
  id: string;
  locale: LocaleValue;
  timezone: string;
  generatedAt: string;
}

export interface MovementNoteInput extends NoteBase {
  type: 'RECEIPT' | 'ISSUE';
  project: string;
  /** What is left of the entry after corrections; or, of an entry voided whole, what it was. */
  lines: readonly MovementNoteLine[];
  voided: boolean;
  /** A line was corrected or taken away, so an earlier copy with this reference may say something else. */
  changed: boolean;
  /** The company's active movement fields, in their order. */
  customFields: readonly FieldDefinitionDto[];
}

export interface TransferNoteInput extends NoteBase {
  from: string;
  to: string;
  status: TransferStatusValue;
  occurredAt: string;
  receivedAt: string | null;
  docNo: string | null;
  note: string | null;
  dispatchedBy: string;
  lines: readonly (NoteLine & { receivedQty: string | null })[];
}

const LINE_COLUMNS = ['line', 'code', 'name', 'unit'] as const;

function note(
  input: NoteBase,
  parts: {
    title: string;
    facts: [label: string, value: string | null, kind?: 'date'][];
    quantities: { key: string; label: string }[];
    lines: readonly (NoteLine & Record<string, unknown>)[];
    signatures: string[];
    notes: string[];
  },
): PrintableReport {
  const labels = reportLabels(input.locale);
  const reference = noteReference(input.id);
  const columns: ReportColumn[] = [
    ...LINE_COLUMNS.map((key) => ({ key, label: key === 'line' ? labels.note.line : labels.columns[key], kind: key === 'line' ? ('int' as const) : ('text' as const) })),
    ...parts.quantities.map((q) => ({ ...q, kind: 'qty' as const })),
  ];
  return {
    title: parts.title,
    filters: { from: null, to: null, projectId: null, projectName: null },
    generatedAt: input.generatedAt,
    locale: input.locale,
    columns,
    rows: parts.lines.map((l, i) => ({
      line: String(i + 1),
      code: l.item.code,
      name: localName(input.locale, l.item, l.item.code),
      unit: l.item.unit,
      ...Object.fromEntries(parts.quantities.map(({ key }) => [key, (l[key] as string | null | undefined) ?? null])),
    })),
    provisional: false,
    notes: parts.notes,
    signed: {
      facts: [[labels.note.reference, reference] as [string, string], ...parts.facts]
        .filter((f): f is [string, string, 'date'?] => f[1] !== null && f[1] !== '')
        .map(([label, value, kind]) => ({ label, value, kind: kind ?? 'text' })),
      signatures: parts.signatures,
      footer: `${parts.title} · ${labels.note.reference}: ${isolatedLtr(reference)}`,
    },
  };
}

/** Several values side by side follow each other in the note's direction, not by the first letter in them. */
const inNoteDirection = (text: string, locale: LocaleValue) => (locale === 'ar' ? isolatedRtl(text) : isolatedLtr(text));

/**
 * Block, floor, apartment and element, those filled in. Each part keeps its own direction, or an Arabic floor changes places
 * with the apartment number after it; together they run in the note's direction, as on screen: left to the first letter in
 * them, "2 / 3 / 7" on an Arabic note would start from the apartment.
 */
function placeOf(l: MovementNoteLine, locale: LocaleValue): string | null {
  const parts = [l.block, l.floor, l.apartment, l.element].filter((p): p is string => !!p).map(isolated);
  if (parts.length === 0) return null;
  return inNoteDirection(parts.join(' / '), locale);
}

/**
 * The note of a receipt or an issue (M38, D-244): the whole entry when it has several lines. No price and no value: the
 * paper goes with the driver. A line corrected since may have its own supplier, day or place, so each fact names every
 * different value its lines hold.
 */
export function movementNote(input: MovementNoteInput): PrintableReport {
  const labels = reportLabels(input.locale);
  const separator = input.locale === 'ar' ? '، ' : ', ';
  const every = (read: (l: MovementNoteLine) => string | null | undefined): string | null => {
    const values = [...new Set(input.lines.map(read).filter((v): v is string => !!v))];
    // One value is isolated by the template; several side by side keep their places only when each is.
    return values.length > 1 ? inNoteDirection(values.map(isolated).join(separator), input.locale) : (values[0] ?? null);
  };
  const details = labels.card.details;
  const receipt = input.type === 'RECEIPT';
  return note(input, {
    title: receipt ? labels.note.receipt : labels.note.issue,
    facts: [
      [labels.columns.date, every((l) => dayInZone(l.occurredAt, input.timezone)), 'date'],
      [labels.columns.project, input.project],
      [details.supplier, every((l) => l.supplier)],
      [details.docNo, every((l) => l.docNo)],
      [details.place, every((l) => placeOf(l, input.locale))],
      [details.supervisor, every((l) => l.supervisor)],
      ...input.customFields.map((def): [string, string | null] => [
        (input.locale === 'ar' ? def.labelAr || def.labelEn : def.labelEn || def.labelAr) || def.key,
        every((l) => {
          const value = ownField(l.customFields as Record<string, unknown> | null, def.key);
          return value === null || value === undefined ? null : String(value);
        }),
      ]),
    ],
    quantities: [{ key: 'qty', label: labels.columns.qty }],
    lines: input.lines.map((l) => ({ ...l })),
    signatures: receipt ? [labels.note.deliveredBy, labels.note.receivedBy] : [labels.note.issuedBy, labels.note.receivedBy],
    notes: input.voided ? [labels.note.voided] : input.changed ? [labels.note.changed] : [],
  });
}

/**
 * The note of a transfer (D-244). While the goods are on the way the received column is empty, to be filled in by hand;
 * after the receipt it holds what has been received so far.
 */
export function transferNote(input: TransferNoteInput): PrintableReport {
  const labels = reportLabels(input.locale);
  const cancelled = input.status === 'CANCELLED';
  return note(input, {
    title: labels.note.transfer,
    facts: [
      [labels.columns.date, dayInZone(input.occurredAt, input.timezone), 'date'],
      [labels.columns.from, input.from],
      [labels.columns.to, input.to],
      [labels.card.details.docNo, input.docNo],
      [labels.note.sentBy, input.dispatchedBy],
      [labels.note.receivedOn, input.receivedAt === null ? null : dayInZone(input.receivedAt, input.timezone), 'date'],
    ],
    quantities: [{ key: 'qty', label: labels.columns.sentQty }, ...(cancelled ? [] : [{ key: 'receivedQty', label: labels.columns.receivedQty }])],
    lines: input.lines.map((l) => ({ ...l })),
    signatures: [labels.note.sentBy, labels.note.driver, labels.note.receivedBy],
    notes: [...(cancelled ? [labels.note.cancelled] : []), ...(input.note ? [isolated(input.note)] : [])],
  });
}
