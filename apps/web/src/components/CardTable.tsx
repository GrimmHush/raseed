/* Explicit ARIA roles on purpose: display:block/flex on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { memo, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dayInZone, formatMoney, formatQty, MovementType, type FieldDefinitionDto, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import type { CardRow } from '../api/queries';
import type { MovementPrefill } from './movementBody';
import { customFieldPairs } from './CustomFieldInputs';
import { PriceEntry } from './PriceEntry';
import { VoidDialog } from './VoidDialog';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { Money } from './ui/Figures';
import { TableWrap } from './ui/TableWrap';
import {
  ACTIONS_START, STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD_STICKY, STACK_TR, STACK_TR_THREE, TABLE, TABLE_DENSE, TH, TH_END, TH_WRAPS, cellLabel,
} from './ui/table';
import { MovementTypeBadge } from './ui/MovementTypeBadge';

const DASH = '—';

/**
 * The first row still waiting for a price, so the provisional-value notice can send the reader to
 * it rather than only stating a number. A DOM id rather than a ref because the notice and the row
 * are rendered by different components, and only one row ever carries it.
 */
export const FIRST_PENDING_ROW_ID = 'card-first-price-pending';

/** A receipt whose price the ledger is still waiting for. A voided one is not counted and not offered. */
const needsPrice = (row: CardRow): boolean =>
  row.pricePending && !row.voided && row.type === MovementType.RECEIPT;

/**
 * The ledger itself. Every figure is the server's: the running balance in particular is computed by
 * the API because a client summing a paginated ledger gets page two wrong (section 13).
 *
 * The flags are reported, not judged. A voided row stays visible, struck through (section 7.4). A row
 * the replay left out has no running balance, and that null is all it means. A row that went below
 * zero keeps its figure and gains a note: imported history will have such rows (section 14), and a
 * card that refuses to show them hides the very defects it is there to report.
 *
 * The date is the COMPANY's calendar day (D-024), the same day the API's `from`/`to` window counts
 * the row in, so a row never sits in a window it is not dated in. `occurredAt` is NOT always UTC
 * midnight: `movementBody.instantFor` sends today's movement as the instant it was entered, so
 * slicing the ISO string dates a 01:00 Nairobi entry on the previous day. Not `toLocaleDateString`:
 * an Arabic locale answers in Eastern Arabic-Indic digits, which section 12 forbids; `dayInZone`
 * always writes Western digits in ISO order.
 */
export interface CardTableProps {
  rows: CardRow[];
  locale: LocaleValue;
  /** The company's IANA zone (the session's `company.timezone`), which every row is dated in. */
  timeZone: string;
  /**
   * Names a row's project, for the consolidated card only. The combined running balance is what
   * makes this necessary: without it, one item held at three sites reads as three times the rows of
   * one site. Absent for a card scoped to one project, where the column would repeat the filter.
   */
  projectName?: (projectId: string) => string;
  /**
   * Whether the signed-in user may price this row, which the caller decides from their role and
   * the row's own project (section 4: a STOREKEEPER only where `storekeeperCanEnterPrices` is set).
   * Absent offers price entry to nobody. Hiding the control is a courtesy; the API's refusal is the
   * guarantee, and both halves are tested.
   */
  canEnterPrice?: (row: CardRow) => boolean;
  /** Called once the server has answered a price entry: the caller re-reads the card and shows this text. */
  onPriceSettled?: (notice: string) => void;
  /**
   * The item this card is for. A row carries no item id, and the correct and request screens
   * prefill from the row, so it is passed here from the card's own route.
   */
  itemId: string;
  /** The company's active movement fields (D-035), for the values a row carries. One array for the card's life: rows are remembered. */
  customFields?: readonly FieldDefinitionDto[];
  /** Called once a void went through, so the caller re-reads the card. */
  onVoided?: () => void;
}

/** What the correct and request-change screens start from, handed over as router state (the API has no single-movement read). */
const prefillOf = (row: CardRow, itemId: string): MovementPrefill => ({
  id: row.id,
  type: row.type,
  projectId: row.projectId,
  itemId,
  qty: row.qty,
  unitPrice: row.unitPrice,
  unitCost: row.unitCost,
  direction: row.direction,
  occurredAt: row.occurredAt,
  expiryDate: row.expiryDate ?? null,
  supplier: row.supplier ?? null,
  docNo: row.docNo ?? null,
  block: row.block ?? null,
  floor: row.floor ?? null,
  apartment: row.apartment ?? null,
  element: row.element ?? null,
  supervisor: row.supervisor ?? null,
  customFields: row.customFields ?? null,
});

/** Block / floor / element of an issue, in that order, as one line; apartment is on the movement itself, not the card. */
const placeOf = (row: CardRow): string => [row.block, row.floor, row.element].filter(Boolean).join(' / ');

const actionsOffered = (row: CardRow): boolean => row.actions.void || row.actions.correct || row.actions.requestEdit;

// The shared table classes (figures line up on their last digit; logical `end`, so in Arabic they sit on the left with
// the reading order). The date never wraps, and the running quantity, the figure a bin card is read for, is set apart:
// heavier, on the brand tint, header and cells alike.
const td = `${STACK_TD} text-start align-top tabular-nums`;
const tdNum = `${STACK_TD_NUM} align-top`;
const tdDate = `${td} whitespace-nowrap`;
const tdRun = `${tdNum} font-semibold sm:bg-brand-50`;

interface LedgerRowProps extends Pick<CardTableProps, 'locale' | 'timeZone' | 'itemId'> {
  row: CardRow;
  t: TFunction<'movements'>;
  /** The project's name; undefined when the card has no project column. */
  project: string | undefined;
  /** The first row still waiting for a price: the notice above sends the reader here. */
  anchored: boolean;
  tagged: boolean;
  actions: boolean;
  customFields: readonly FieldDefinitionDto[] | undefined;
  /** Whether this row offers price entry. */
  offer: boolean;
  columns: number;
  setPricing: (id: string | null) => void;
  setVoiding: (id: string | null) => void;
  /** Given only while this row's price form is open. */
  onPriceSettled: ((notice: string) => void) | undefined;
}

/**
 * One movement, remembered (M28): each Load more drew every row already on screen again, so the twentieth page took
 * about nine times as long as the first (`scripts/perf/item-card.mjs`). Every prop is a value or a stable function;
 * one made on each render would undo it.
 */
const LedgerRow = memo(function LedgerRow({
  row, t, locale, timeZone, itemId, project, anchored, tagged, actions, offer, columns, customFields, setPricing, setVoiding, onPriceSettled,
}: LedgerRowProps) {
  const qty = formatQty(row.qty, locale);
  const custom = customFieldPairs(customFields ?? [], row.customFields, locale);
  return (
    <>
      <tr
        role="row"
        id={anchored ? FIRST_PENDING_ROW_ID : undefined}
        // Focusable only programmatically, for the notice's own control: it is a row, not a
        // stop on the way to the save button.
        tabIndex={anchored ? -1 : undefined}
        className={`${project === undefined ? STACK_TR_THREE : STACK_TR} ${row.voided ? 'text-ink-subtle line-through' : 'text-ink'}`}
      >
        <td role="cell" className={`${tdDate} ${STACK_LABEL}`} {...cellLabel(t('card.date'))}>{dayInZone(row.occurredAt, timeZone)}</td>
        {/* A project name is user data of unknown direction, so it is isolated as AppShell isolates a company name. */}
        {project !== undefined && <td role="cell" className={`${td} ${STACK_LABEL}`} {...cellLabel(t('card.project'))}><bdi>{project}</bdi></td>}
        {/* The card's first line, and it names itself: what happened, then when, how much and what was left. */}
        <td role="cell" className={`${td} order-first sm:order-none ${STACK_FULL}`}>
          <div className="space-y-1">
            <span className="block"><MovementTypeBadge type={row.type as MovementTypeValue} voided={row.voided} /></span>
            {/* Inline-block badges: a parent's line-through is not drawn through them, and they are what explains it. */}
            <span className="flex flex-wrap gap-1">
              {row.voided && <Badge tone="neutral">{t('card.voided')}</Badge>}
              {!row.inBalance && <Badge tone="neutral">{t('card.notCounted')}</Badge>}
              {row.negative && <Badge tone="warning">{t('card.negative')}</Badge>}
              {row.pricePending && <Badge tone="warning">{t('card.pricePending')}</Badge>}
              {row.changeRequested && <Badge tone="info">{t('card.changeRequested')}</Badge>}
            </span>
            {row.voided && row.voidReason && (
              // Inline-block: the row's line-through stops at it, and the reason is what the strike-through needs.
              <span className="inline-block text-xs text-ink-muted no-underline">
                {t('card.voidReason')}: <bdi>{row.voidReason}</bdi>
              </span>
            )}
            {(row.returnReason || row.reason || row.returnNote) && (
              <span className="inline-block text-xs text-ink-muted no-underline">
                {t('card.voidReason')}: {row.returnReason && t(`entry.returnReasons.${row.returnReason}`)}
                {row.returnReason && (row.reason || row.returnNote) && ' · '}
                {(row.reason || row.returnNote) && <bdi>{row.reason ?? row.returnNote}</bdi>}
              </span>
            )}
            {(row.supplier || row.docNo) && (
              <span className="inline-block text-xs text-ink-muted no-underline">
                {row.supplier && <>{t('entry.supplier')}: <bdi>{row.supplier}</bdi></>}
                {row.supplier && row.docNo && ' · '}
                {row.docNo && <>{t('entry.docNo')}: <bdi>{row.docNo}</bdi></>}
              </span>
            )}
            {custom.length > 0 && (
              <span className="inline-block text-xs text-ink-muted no-underline">
                {custom.map(({ key, label, value }, i) => (
                  <span key={key}>{i > 0 && ' · '}<bdi>{label}</bdi>: <bdi>{value}</bdi></span>
                ))}
              </span>
            )}
            {row.transferId && (
              <Link to={`/transfers/${row.transferId}`} className="flex min-h-8 w-fit items-center text-xs font-semibold text-brand-700 underline coarse:min-h-11">
                {t('card.viewTransfer')}
              </Link>
            )}
          </div>
        </td>
        {/* Tags are user text of unknown direction: isolated like a project name. */}
        {tagged && <td role="cell" className={`${td} ${STACK_HIDE}`}>{placeOf(row) && <bdi>{placeOf(row)}</bdi>}</td>}
        {/* One quantity on a card, labelled by its direction; the other column is empty and stays out of it. */}
        <td
          role="cell"
          className={row.direction === 'IN' ? `${tdNum} ${STACK_LABEL}` : `${tdNum} ${STACK_HIDE}`}
          data-cell={row.direction === 'IN' ? 'qty' : undefined}
          {...(row.direction === 'IN' ? cellLabel(t('card.in')) : {})}
        >{row.direction === 'IN' ? qty : ''}</td>
        <td
          role="cell"
          className={row.direction === 'OUT' ? `${tdNum} ${STACK_LABEL}` : `${tdNum} ${STACK_HIDE}`}
          data-cell={row.direction === 'OUT' ? 'qty' : undefined}
          {...(row.direction === 'OUT' ? cellLabel(t('card.out')) : {})}
        >{row.direction === 'OUT' ? qty : ''}</td>
        <td role="cell" className={`${tdNum} ${STACK_HIDE}`}><Money value={row.pricePending ? null : row.unitCost} /></td>
        <td role="cell" className={`${tdNum} ${STACK_HIDE}`}><Money value={row.pricePending ? null : row.totalValue} /></td>
        <td role="cell" className={`${tdRun} ${STACK_LABEL}`} {...cellLabel(t('card.runningQty'))} data-testid="running-qty">{row.runningBalance ? formatQty(row.runningBalance.qty, locale) : DASH}</td>
        <td role="cell" className={`${tdNum} ${STACK_HIDE}`} data-testid="running-value">{row.runningBalance ? formatMoney(row.runningBalance.value, locale) : DASH}</td>
        {actions && (
          <td role="cell" className={`${td} ${STACK_FULL}`}>
            <div className={ACTIONS_START} data-testid="row-actions">
            {offer && !onPriceSettled && (
              <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => setPricing(row.id)}>
                {t('card.price.action')}
              </Button>
            )}
            {row.actions.void && (
              <Button variant="ghost" size="sm" className="whitespace-nowrap" onClick={() => setVoiding(row.id)}>
                {t('card.rowActions.void')}
              </Button>
            )}
            {row.actions.correct && (
              <Link
                to={`/movements/${row.id}/correct`}
                state={{ movement: prefillOf(row, itemId) }}
                className="flex min-h-8 items-center whitespace-nowrap rounded-control px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 coarse:min-h-11"
              >
                {t('card.rowActions.correct')}
              </Link>
            )}
            {row.actions.requestEdit && (
              <Link
                to={`/movements/${row.id}/request-edit`}
                state={{ movement: prefillOf(row, itemId) }}
                className="flex min-h-8 items-center whitespace-nowrap rounded-control px-3 text-sm font-semibold text-brand-700 hover:bg-brand-50 coarse:min-h-11"
              >
                {t('card.rowActions.requestEdit')}
              </Link>
            )}
            </div>
          </td>
        )}
      </tr>
      {/* The form sits under its own row, across the table: a price input inside one cell of a
          ledger is unusable on a phone. */}
      {onPriceSettled && (
        <tr role="row" className="block sm:table-row">
          <td role="cell" colSpan={columns} className="block px-3 py-3 sm:table-cell">
            <PriceEntry row={row} onSettled={onPriceSettled} onCancel={() => setPricing(null)} />
          </td>
        </tr>
      )}
    </>
  );
});

export function CardTable({ rows, locale, timeZone, projectName, canEnterPrice, onPriceSettled, itemId, customFields, onVoided }: CardTableProps) {
  const { t } = useTranslation('movements');
  const [pricing, setPricing] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const th = `${TH} ${TH_WRAPS}`;
  const thNum = `${TH_END} ${TH_WRAPS}`;
  const thRun = `${thNum} bg-brand-50`;

  const offersPrice = (row: CardRow): boolean =>
    needsPrice(row) && canEnterPrice !== undefined && onPriceSettled !== undefined && canEnterPrice(row);
  // The row the notice above sends the reader to. It is the first row still waiting for a price
  // whether or not this reader may price it: a manager without the right still needs to find it.
  const anchor = rows.find(needsPrice)?.id ?? null;
  // No column at all when nothing in view can be acted on: an empty column of empty cells reads as
  // a feature that is broken rather than as one that does not apply.
  const actions = rows.some((row) => offersPrice(row) || actionsOffered(row));
  // The same rule for the tags: a column of empty cells says nothing, so it exists only when a row has one.
  const tagged = rows.some((row) => placeOf(row) !== '');
  const columns = 8 + (projectName ? 1 : 0) + (tagged ? 1 : 0) + (actions ? 1 : 0);

  return (
    <TableWrap label={t('card.ledger')} sticky className="rounded-card bg-card shadow-card">
      {/* Explicit roles: display:block on table parts drops their semantics in Safari (as on the item list, M21). */}
      <table role="table" className={`${TABLE} ${TABLE_DENSE} ${STACK_TABLE}`}>
        <caption className="sr-only">{t('card.ledger')}</caption>
        <thead role="rowgroup" className={STACK_THEAD_STICKY}>
          <tr role="row">
            <th role="columnheader" scope="col" className={th}>{t('card.date')}</th>
            {projectName && <th role="columnheader" scope="col" className={th}>{t('card.project')}</th>}
            <th role="columnheader" scope="col" className={th}>{t('card.type')}</th>
            {tagged && <th role="columnheader" scope="col" className={th}>{t('card.place')}</th>}
            <th role="columnheader" scope="col" className={thNum}>{t('card.in')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.out')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.unitCost')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.total')}</th>
            <th role="columnheader" scope="col" className={thRun}>{t('card.runningQty')}</th>
            <th role="columnheader" scope="col" className={thNum}>{t('card.runningValue')}</th>
            {actions && <th role="columnheader" scope="col" className={th}>{t('card.actions')}</th>}
          </tr>
        </thead>
        <tbody role="rowgroup" className={STACK_TBODY}>
          {rows.map((row) => {
            const offer = offersPrice(row);
            const open = offer && pricing === row.id;
            return (
              <LedgerRow
                key={row.id}
                row={row}
                t={t}
                locale={locale}
                timeZone={timeZone}
                itemId={itemId}
                project={projectName?.(row.projectId)}
                anchored={row.id === anchor}
                tagged={tagged}
                actions={actions}
                offer={offer}
                columns={columns}
                customFields={customFields}
                setPricing={setPricing}
                setVoiding={setVoiding}
                // The caller's function is new on every render: only the open row needs it.
                onPriceSettled={open ? onPriceSettled : undefined}
              />
            );
          })}
        </tbody>
      </table>
      {voiding && (
        <VoidDialog
          movementId={voiding}
          onClose={() => setVoiding(null)}
          onVoided={() => { setVoiding(null); onVoided?.(); }}
        />
      )}
    </TableWrap>
  );
}
