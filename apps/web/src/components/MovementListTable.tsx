/* Explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { memo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dayInZone, MovementType, type FieldDefinitionDto, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import type { MovementListRow } from '../api/queries';
import { customFieldPairs } from './CustomFieldInputs';
import { displayName } from './itemName';
import { Place } from './Place';
import { NoteReference, PrintNote } from './PrintNote';
import { Badge } from './ui/Badge';
import { Money, Quantity } from './ui/Figures';
import { MovementTypeBadge } from './ui/MovementTypeBadge';
import { TableWrap } from './ui/TableWrap';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD_STICKY, STACK_TR, TABLE, TABLE_DENSE, TH, TH_END, TH_WRAPS, cellLabel,
} from './ui/table';

const td = `${STACK_TD} text-start align-top tabular-nums`;
const tdNum = `${STACK_TD_NUM} align-top`;
// Inline-block: a voided row's line-through is not drawn through it (as on the item card).
const NOTE = 'inline-block text-xs text-ink-muted no-underline';

/** The parts of where an issue went that were filled in. */
const placeOf = (row: MovementListRow): string[] => [row.block, row.floor, row.apartment, row.element].filter((part): part is string => !!part);

/** The row's own custom values as "Label: value", for the active `definitions` only. */
function RowCustomFields({ values, definitions, locale }: {
  values: MovementListRow['customFields'];
  definitions: readonly FieldDefinitionDto[];
  locale: LocaleValue;
}) {
  return customFieldPairs(definitions, values, locale).map(({ key, label, value }) => (
    <span key={key} className="block">
      <span className={NOTE}><bdi>{label}</bdi>: <bdi>{value}</bdi></span>
    </span>
  ));
}

interface ListRowProps {
  row: MovementListRow;
  t: TFunction<'movements'>;
  locale: LocaleValue;
  timeZone: string;
  definitions: readonly FieldDefinitionDto[];
  projects: boolean;
  placed: boolean;
}

/** One movement, remembered: Load more must not draw again every row already on screen (M28). */
const ListRow = memo(function ListRow({ row, t, locale, timeZone, definitions, projects, placed }: ListRowProps) {
  const day = dayInZone(row.occurredAt, timeZone);
  const place = placeOf(row);
  const quantity = (direction: MovementListRow['direction']) => {
    const here = row.direction === direction;
    return (
      <td
        role="cell"
        className={`${tdNum} ${here ? STACK_LABEL : STACK_HIDE}`}
        {...(here ? { 'data-cell': 'qty', ...cellLabel(t(direction === 'IN' ? 'card.in' : 'card.out')) } : {})}
      >{here && <Quantity value={row.qty} unit={row.item.unit} />}</td>
    );
  };
  return (
    <tr role="row" className={`${STACK_TR} ${row.voided ? 'text-ink-subtle line-through' : 'text-ink'}`}>
      <td role="cell" className={`${td} whitespace-nowrap ${STACK_LABEL}`} {...cellLabel(t('card.date'))}>{day}</td>
      {/* A card's first two lines, which name themselves: what happened, and to which item. */}
      <td role="cell" className={`${td} order-first sm:order-none ${STACK_FULL}`}>
        <div className="space-y-1">
          <span className="block"><MovementTypeBadge type={row.type as MovementTypeValue} voided={row.voided} /></span>
          {(row.voided || row.pricePending) && (
            <span className="flex flex-wrap gap-1">
              {row.voided && <Badge tone="neutral">{t('card.voided')}</Badge>}
              {row.pricePending && <Badge tone="warning">{t('card.pricePending')}</Badge>}
            </span>
          )}
          {row.voided && row.voidReason && <span className={NOTE}>{t('card.voidReason')}: <bdi>{row.voidReason}</bdi></span>}
          {(row.returnReason || row.reason || row.returnNote) && (
            <span className={NOTE}>
              {t('card.voidReason')}: {row.returnReason && t(`entry.returnReasons.${row.returnReason}`)}
              {row.returnReason && (row.reason || row.returnNote) && ' · '}
              {(row.reason || row.returnNote) && <bdi>{row.reason ?? row.returnNote}</bdi>}
            </span>
          )}
          {(row.supplier || row.docNo) && (
            <span className={NOTE}>
              {row.supplier && <>{t('entry.supplier')}: <bdi>{row.supplier}</bdi></>}
              {row.supplier && row.docNo && ' · '}
              {row.docNo && <>{t('entry.docNo')}: <bdi>{row.docNo}</bdi></>}
            </span>
          )}
          {row.supervisor && <span className="block"><span className={NOTE}>{t('entry.tags.supervisor')}: <bdi>{row.supervisor}</bdi></span></span>}
          <RowCustomFields values={row.customFields} definitions={definitions} locale={locale} />
          {row.transferId && (
            <Link to={`/transfers/${row.transferId}`} className="flex min-h-8 w-fit items-center text-xs font-semibold text-brand-700 underline coarse:min-h-11">
              {t('card.viewTransfer')}
            </Link>
          )}
          {(row.type === MovementType.RECEIPT || row.type === MovementType.ISSUE) && (
            <>
              <span className="block"><span className={NOTE}><NoteReference id={row.documentId ?? row.id} /></span></span>
              <PrintNote of="movements" id={row.id} item={displayName(row.item, locale)} />
            </>
          )}
        </div>
      </td>
      <td role="cell" className={`${td} order-first sm:order-none ${STACK_FULL}`}>
        {/* The card of that item in that project on that day, as the search opens it: the row, with its buttons, is in view. */}
        <Link
          to={`/items/${row.item.id}/card?projectId=${row.project.id}&from=${day}&to=${day}`}
          className="flex min-h-8 w-fit max-w-full flex-col justify-center coarse:min-h-11"
        >
          <span className="font-semibold text-brand-700 underline"><bdi>{displayName(row.item, locale)}</bdi></span>
          <span className="font-mono text-xs text-ink-muted"><bdi>{row.item.code}</bdi></span>
        </Link>
      </td>
      {/* Names and places are user text of unknown direction, so each is isolated. */}
      {projects && <td role="cell" className={`${td} ${STACK_LABEL}`} {...cellLabel(t('card.project'))}><bdi>{row.project.name}</bdi></td>}
      {placed && (
        <td role="cell" className={`${td} ${place.length > 0 ? STACK_LABEL : STACK_HIDE}`} {...(place.length > 0 ? cellLabel(t('card.place')) : {})}><Place parts={place} /></td>
      )}
      {quantity('IN')}
      {quantity('OUT')}
      <td role="cell" className={`${tdNum} ${STACK_HIDE}`}><Money value={row.pricePending ? null : row.unitCost} /></td>
      <td role="cell" className={`${tdNum} ${STACK_LABEL}`} {...cellLabel(t('card.total'))}><Money value={row.pricePending ? null : row.totalValue} /></td>
    </tr>
  );
});

/**
 * The movements of every item (M38, D-241), marked as the item card marks them. Every figure is the server's. There is no
 * running balance (it has no meaning across items). A receipt or an issue prints its note (D-244); what changes a row is on
 * the item's card, which each row opens.
 * A row is dated on the company's calendar day (D-024), the day the period filter counts it in.
 */
export function MovementListTable({ rows, timeZone, definitions, projects }: {
  rows: MovementListRow[];
  timeZone: string;
  /** The active custom fields of a movement, read once by the screen: the rows are remembered. */
  definitions: readonly FieldDefinitionDto[];
  /** Whether rows of several projects may be listed: with one, the column would repeat the filter. */
  projects: boolean;
}) {
  const { t, i18n } = useTranslation('movements');
  const locale = i18n.language as LocaleValue;
  const th = `${TH} ${TH_WRAPS}`;
  const thNum = `${TH_END} ${TH_WRAPS}`;
  // No column of empty cells: the place is there once a row has one.
  const placed = rows.some((row) => placeOf(row).length > 0);
  return (
    <TableWrap label={t('card.ledger')} sticky className="rounded-card bg-card shadow-card">
      <table role="table" className={`${TABLE} ${TABLE_DENSE} ${STACK_TABLE}`}>
        <caption className="sr-only">{t('card.ledger')}</caption>
        <thead role="rowgroup" className={STACK_THEAD_STICKY}>
          <tr role="row">
            <th role="columnheader" scope="col" className={th}>{t('card.date')}</th>
            <th role="columnheader" scope="col" className={th}>{t('card.type')}</th>
            <th role="columnheader" scope="col" className={th}>{t('list.item')}</th>
            {projects && <th role="columnheader" scope="col" className={th}>{t('card.project')}</th>}
            {placed && <th role="columnheader" scope="col" className={th}>{t('card.place')}</th>}
            <th role="columnheader" scope="col" className={thNum}>{t('card.in')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.out')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.unitCost')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.total')}</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className={STACK_TBODY}>
          {rows.map((row) => (
            <ListRow key={row.id} row={row} t={t} locale={locale} timeZone={timeZone} definitions={definitions} projects={projects} placed={placed} />
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}
