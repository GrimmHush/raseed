/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { dayInZone, dec, ERROR_CODES, formatMoney, formatQtyUnit, noteReference, receiveRestSchema, receiveTransferSchema, Role, SyncCommandType, TransferStatus, type LocaleValue } from '@raseed/shared';
import { ApiError, isGatewayError } from '../api/client';
import { useApi, type TransferLineView, type TransferView } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { newId } from '../auth/deviceId';
import { serverFields, useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { displayName } from '../components/itemName';
import { PrintNote } from '../components/PrintNote';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { instantFor, isValidReason, nearBackdateLimit } from '../components/movementBody';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Dialog } from '../components/ui/Dialog';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD, STACK_TR, TABLE, TH, TH_NUM, cellLabel,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { Field } from '../components/ui/Field';
import { Money } from '../components/ui/Figures';
import { Input } from '../components/ui/Input';
import { isNetworkFailure, transferFromCache, useCacheRead } from '../offline/cache';
import { useOffline } from '../offline/OfflineProvider';
import { listMine, onOutboxChange } from '../offline/outbox';
import { readReference } from '../offline/reference';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';
import { LoadingStatus } from '../components/ui/LoadingStatus';

/** True while `typed` is a quantity strictly below `sent`: a comparison only, never a computed value. */
function isBelow(typed: string, sent: string): boolean {
  if (!/^\d+(\.\d+)?$/.test(typed.trim())) return false;
  return dec(typed.trim()).lessThan(dec(sent));
}

function isAbove(typed: string, sent: string): boolean {
  if (!/^\d+(\.\d+)?$/.test(typed.trim())) return false;
  return dec(typed.trim()).greaterThan(dec(sent));
}

/**
 * Enter goes on to the next quantity, its number selected as Tab selects it, and from the last one to the button. Only
 * the button sends: a received quantity cannot be taken back.
 */
function onEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
  const from = event.target as HTMLElement;
  // A key held down goes one step, not on into the button.
  if (event.repeat) event.preventDefault();
  if (event.repeat || !from.matches('input')) return;
  event.preventDefault();
  const boxes = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')];
  const at = boxes.indexOf(from as HTMLInputElement);
  const next = at < 0 ? undefined : boxes[at + 1];
  if (next) {
    next.focus();
    next.select();
  } else event.currentTarget.querySelector<HTMLElement>('button[type="submit"]')?.focus();
}

/** The form is off while it is sent, and that took the focus from the button (`id`): it goes back there when the send fails. */
function useFocusBack(saving: boolean, id: string) {
  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !saving && document.activeElement === document.body) document.getElementById(id)?.focus({ preventScroll: true });
    wasSaving.current = saving;
  }, [saving, id]);
}

/**
 * One transfer: header, lines, and what the reader may do (`canReceive`, `canReceiveRest`, `canCancel`: the server's verdicts, never
 * re-derived here). Every value, including the short quantity and its value, is shown as the server sent it.
 *
 * Offline (D-046): in offline mode, or when the read fails with NETWORK, an incoming DISPATCHED transfer opens from
 * the reference cache, its cached `canReceive` trusted. A receipt is then queued as TRANSFER_RECEIVE, and once one is
 * queued for this transfer the form is not offered again. Cancelling, and receiving the rest
 * of a short transfer (D-239), need the server. A transfer the server sent stays on the page when the signal goes, and so
 * does what was typed under it: never replaced by the phone's copy, which may be older.
 */
export function TransferDetail() {
  const { id = '' } = useParams();
  // The search opens another transfer from here: a page of its own, so what was typed or said on this one does not go with it.
  return <TransferPage key={id} id={id} />;
}

function TransferPage({ id }: { id: string }) {
  const { t, i18n } = useTranslation(['transfers', 'common', 'offline']);
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const userId = useAuth().session?.user.id;
  const { read, offline } = useCacheRead();
  const [view, setView] = useState<TransferView | null>(null);
  // A TRANSFER_RECEIVE for this transfer is waiting in this user's outbox.
  const [queued, setQueued] = useState(false);
  // B6: the receipt queued here is dated near the back-date limit, so its sync may be refused.
  const [queuedBackdate, setQueuedBackdate] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // D-239: the transfer had changed: why a send was refused, or that something else is missing now. It outlives the form.
  const [changed, setChanged] = useState<string | null>(null);
  /** The parts received here: each starts the form of D-239 afresh. Nothing else may, or a typed quantity is lost. */
  const [parts, setParts] = useState(0);
  const [cancelling, setCancelling] = useState(false);

  /** What is on the page came from the server. */
  const fromServer = useRef(false);
  /** Reads and answers in order: a read begun before a receipt made here, and answered after it, must not put the old figures back. */
  const order = useRef({ last: 0, shown: 0 });
  const show = useCallback((next: TransferView, turn = (order.current.last += 1)) => {
    if (turn < order.current.shown) return;
    order.current.shown = turn;
    setView(next);
    setLoadError(null);
  }, []);
  const load = useCallback(async () => {
    const turn = (order.current.last += 1);
    try {
      let answered = false;
      const next = await read(
        async () => {
          const answer = await api.getTransfer(id);
          answered = true;
          return answer;
        },
        (reference) => (fromServer.current ? null : transferFromCache(reference, id)),
      );
      if (answered) fromServer.current = true;
      show(next, turn);
    } catch (failure) {
      if (turn < order.current.last) return;
      if (!isNetworkFailure(failure)) setLoadError(forError(failure));
      else if (!fromServer.current) setLoadError(t('offline:transfer.notCached'));
      // Still on the page. Offline the app says so itself; online, it may be out of date, and can be read again.
      else setLoadError(offline ? null : forError(failure));
    }
  }, [api, forError, id, offline, read, show, t]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!userId) return undefined;
    let live = true;
    const read = () => {
      void listMine(userId).then((mine) => {
        if (!live) return;
        setQueued(mine.some((c) => c.type === SyncCommandType.TRANSFER_RECEIVE && (c.payload as { transferId?: unknown } | null)?.transferId === id));
      });
    };
    read();
    const off = onOutboxChange(read);
    return () => { live = false; off(); };
  }, [userId, id]);

  // The queued receipt left the outbox: synced (the transfer is no longer in transit) or refused (it is again offered).
  // Either way the page is read again, rather than showing the form from before the receipt was queued.
  const wasQueued = useRef(false);
  useEffect(() => {
    if (wasQueued.current && !queued) void load();
    wasQueued.current = queued;
  }, [queued, load]);

  return (
    <AppShell>
      <Page width="reading">
        <Link to="/transfers" className={BACK_LINK}>{t('transfers:detail.back')}</Link>
        {/* Nothing to name (a wrong address, another project's record): the page still needs its one h1. */}
        {loadError && !view && <PageHeader title={t('transfers:title')} />}
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {notice && <p role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">{notice}</p>}
        {queued && (
          <div role="status" className="space-y-1 animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
            <p>{t('offline:queued.saved')}</p>
            {queuedBackdate && <p className="font-semibold text-warning-700">{t('offline:queued.backdate')}</p>}
          </div>
        )}
        {!view && !loadError && <LoadingStatus shape="record" />}
        {view && (
          <>
            <Header view={view} locale={locale} offline={offline} />
            <LinesTable view={view} locale={locale} />
            {view.canReceive && !queued && (
              <ReceiveForm
                view={view}
                onReceived={(next) => { show(next); setNotice(t('transfers:receive.done')); }}
                onQueued={(backdate) => { setQueuedBackdate(backdate); setQueued(true); }}
                onStale={() => void load()}
              />
            )}
            {changed && <Alert>{changed}</Alert>}
            {view.canReceiveRest && (
              <RestForm
                key={parts}
                view={view}
                offline={offline}
                onAttempt={() => { setChanged(null); setNotice(null); }}
                onReceived={(next) => { show(next); setParts((n) => n + 1); setChanged(null); setNotice(t('transfers:rest.done')); }}
                onMoved={() => { setChanged(t('transfers:rest.changed')); setNotice(null); }}
                onStale={(why) => { setChanged(why); void load(); }}
              />
            )}
            {view.toArchived && view.status === TransferStatus.PARTIALLY_RECEIVED && (
              <p className="text-sm text-ink-muted">{t('transfers:rest.archived', { project: `\u2068${view.to.name}\u2069` })}</p>
            )}
            {view.canCancel && !offline && (
              <Button variant="secondary" writes className="min-h-11 !text-danger-700" onClick={() => setCancelling(true)}>{t('transfers:cancel.open')}</Button>
            )}
            {cancelling && (
              <CancelDialog
                transferId={view.id}
                onClose={() => setCancelling(false)}
                onCancelled={(next) => { setCancelling(false); show(next); }}
                onStale={() => { setCancelling(false); void load(); }}
              />
            )}
          </>
        )}
      </Page>
    </AppShell>
  );
}

function Header({ view, locale, offline }: { view: TransferView; locale: LocaleValue; offline: boolean }) {
  const { t } = useTranslation(['transfers', 'movements']);
  const timeZone = useCompanyTimeZone();
  const row = (label: string, value: string | null) =>
    value ? (
      <div className="flex flex-wrap gap-x-2">
        <dt className="font-semibold text-ink-muted">{label}</dt>
        <dd className="text-ink"><bdi>{value}</bdi></dd>
      </div>
    ) : null;
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('detail.title')}
        actions={<TransferStatusBadge status={view.status} discrepancyValue={view.hasDiscrepancy ? view.discrepancyValue : undefined} />}
      />
      <Card>
        <dl className="space-y-1 text-sm">
          {row(t('detail.from'), view.from.name)}
          {row(t('detail.to'), view.to.name)}
          {row(t('detail.date'), dayInZone(view.occurredAt, timeZone))}
          {row(t('movements:note.reference'), noteReference(view.id))}
          {row(t('detail.docNo'), view.docNo)}
          {row(t('detail.note'), view.note)}
          {row(t('detail.dispatchedBy'), view.dispatchedBy.name)}
          {row(t('detail.receivedAt'), view.receivedAt ? dayInZone(view.receivedAt, timeZone) : null)}
          {row(t('detail.receivedBy'), view.receivedBy?.name ?? null)}
          {row(t('detail.cancelledAt'), view.cancelledAt ? dayInZone(view.cancelledAt, timeZone) : null)}
          {row(t('detail.cancelReason'), view.cancelReason)}
          {view.hasDiscrepancy && row(t('detail.discrepancy'), formatMoney(view.discrepancyValue, locale))}
        </dl>
        {!offline && <div className="mt-4"><PrintNote of="transfers" id={view.id} /></div>}
      </Card>
    </div>
  );
}

function LinesTable({ view, locale }: { view: TransferView; locale: LocaleValue }) {
  const { t } = useTranslation('transfers');
  return (
    <Card title={t('detail.lines')}>
      <TableWrap label={t('detail.lines')} className="-mx-4 sm:mx-0">
        {/* Explicit roles: display:grid on table parts drops their semantics in Safari (as on the item list, M21). */}
        <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
          <caption className="sr-only">{t('detail.lines')}</caption>
          <thead role="rowgroup" className={STACK_THEAD}>
            <tr role="row">
              <th role="columnheader" scope="col" className={TH}>{t('detail.item')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.sent')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.received')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.short')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.shortValue')}</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className={STACK_TBODY}>
            {view.lines.map((line) => <LineRow key={line.id} line={line} locale={locale} />)}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

function LineRow({ line, locale }: { line: TransferLineView; locale: LocaleValue }) {
  const { t } = useTranslation('transfers');
  const short = line.shortQty !== null && dec(line.shortQty).greaterThan(0);
  const qty = (value: string | null) => (value === null ? '' : formatQtyUnit(value, line.item.unit, locale));
  const figure = `${STACK_TD_NUM} ${STACK_LABEL}`;
  // The card leaves out what there is nothing to say about: no shortage, no value of one.
  const shortCell = `${short ? figure : `${STACK_TD_NUM} ${STACK_HIDE}`} ${short ? 'font-semibold text-danger-700' : ''}`;
  return (
    <tr role="row" className={`${STACK_TR} ${short ? 'bg-danger-50' : ''}`}>
      <td role="cell" className={`${STACK_TD} ${STACK_FULL}`}>
        <span className="block font-mono text-xs font-semibold text-ink"><bdi>{line.item.code}</bdi></span>
        <span className="block text-ink-muted"><bdi>{displayName(line.item, locale)}</bdi></span>
      </td>
      <td role="cell" className={figure} {...cellLabel(t('detail.sent'))}>{qty(line.sentQty)}</td>
      <td role="cell" className={figure} {...cellLabel(t('detail.received'))}>{line.receivedQty === null ? <span className="text-ink-subtle">{t('detail.notYet')}</span> : qty(line.receivedQty)}</td>
      <td role="cell" className={shortCell} {...cellLabel(t('detail.short'))}>{line.shortQty === null ? '' : qty(line.shortQty)}</td>
      <td role="cell" className={shortCell} {...cellLabel(t('detail.shortValue'))}><Money value={line.shortValue} empty="" /></td>
    </tr>
  );
}

function ReceiveForm({ view, onReceived, onQueued, onStale }: {
  view: TransferView;
  onReceived: (next: TransferView) => void;
  /** The receipt went to the outbox (D-046) rather than to the server; `backdate` is B6's warning. */
  onQueued: (backdate: boolean) => void;
  onStale: () => void;
}) {
  const { t, i18n } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const offlineCtx = useOffline();
  const { session } = useAuth();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const [qtys, setQtys] = useState<Record<string, string>>(() => Object.fromEntries(view.lines.map((l) => [l.id, l.sentQty])));
  const timeZone = useCompanyTimeZone();
  const [date, setDate] = useState(() => dayInZone(new Date(), timeZone));
  /** The client command id of the receipt on the form, kept until it is edited or recorded (as in MovementEntry). */
  const commandId = useRef<string | null>(null);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [dateBad, setDateBad] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useFocusBack(saving, 'receive-submit');
  // D-047 and M22 Task 5: an edited received quantity holds the update banner's Reload and asks before leaving. No
  // allowLeave(): a receipt never navigates; it replaces this form with the result (onReceived, onQueued).
  const { guard } = useUnsavedChanges(view.lines.some((l) => qtys[l.id] !== l.sentQty));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    setDateBad(false);
    const body = {
      occurredAt: instantFor(date, new Date(), timeZone),
      lines: view.lines.map((l) => ({ lineId: l.id, receivedQty: (qtys[l.id] ?? '').trim() })),
    };
    const parsed = receiveTransferSchema.safeParse(body);
    const invalid = new Set<string>();
    let invalidDate = false;
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'occurredAt') invalidDate = true;
        if (issue.path[0] === 'lines' && typeof issue.path[1] === 'number') invalid.add(view.lines[issue.path[1]]!.id);
      }
    }
    for (const l of view.lines) if (isAbove(qtys[l.id] ?? '', l.sentQty)) invalid.add(l.id);
    if (invalid.size > 0 || invalidDate || !parsed.success) {
      setBad(invalid);
      setDateBad(invalidDate);
      if (invalid.size === 0 && !invalidDate) setFailure(forError(new ApiError(ERROR_CODES.VALIDATION_FAILED, 422)));
      return;
    }
    setBad(new Set());
    setSaving(true);
    // D-046: one client id per submit, on the direct POST and, if that fails with NETWORK, on the queued command, so a
    // receipt that did land is answered DUPLICATE at sync (Review Focus 1). The payload is the online body plus the
    // transfer id the route carries online. Outside the OfflineProvider there is no outbox, and the POST is today's.
    commandId.current ??= newId();
    const id = commandId.current;
    const queue = async () => {
      await offlineCtx!.enqueue({ id, type: SyncCommandType.TRANSFER_RECEIVE, payload: { transferId: view.id, ...body } });
      commandId.current = null;
      // B6: the receipt's movements are back-date-checked at sync like any other (insertMovement); a stores manager
      // is not bound by the limit. The limit is the cached one; with no cache there is nothing to warn from.
      const user = session?.user;
      const limit = user && user.role !== Role.STORES_MANAGER ? (await readReference(user.id))?.data.company.backdateLimitDays : undefined;
      onQueued(typeof limit === 'number' && nearBackdateLimit(body.occurredAt, new Date(), limit, timeZone));
    };
    try {
      if (offlineCtx && (!offlineCtx.online || await offlineCtx.hasPending())) {
        // Offline, or (B3) earlier entries are queued: this receipt goes behind them.
        await queue();
        return;
      }
      // Ruling F-2: received only as the user who submitted it; a session now another user's refuses it (USER_CHANGED).
      const userId = session?.user.id;
      const next = await api.receiveTransfer(view.id, offlineCtx ? { ...body, clientCommandId: id } : body, userId ? { expectUserId: userId } : undefined);
      commandId.current = null;
      onReceived(next);
    } catch (error) {
      // A gateway 502/503/504 before the indicator flips is the same doubt as NETWORK: the receipt may have landed, and
      // the id it carried answers it DUPLICATE at sync (final review I3).
      if (offlineCtx && (isNetworkFailure(error) || isGatewayError(error))) {
        try {
          await queue();
          return;
        } catch (storeFailure) {
          setFailure(forError(storeFailure));
          setSaving(false);
          return;
        }
      }
      const fields = serverFields(error);
      if (fields.some((f) => f.path.startsWith('lines.'))) {
        setBad(new Set(fields.flatMap((f) => { const i = Number(f.path.split('.')[1]); return Number.isInteger(i) && view.lines[i] ? [view.lines[i]!.id] : []; })));
      } else if (fields.some((f) => f.path === 'occurredAt')) setDateBad(true);
      else setFailure(forError(error));
      // Someone else's receipt or cancel got there first: re-read, so the page shows what is true now.
      if (error instanceof ApiError && error.code === ERROR_CODES.TRANSFER_NOT_IN_TRANSIT) onStale();
      setSaving(false);
    }
  }

  return (
    <Card title={t('transfers:receive.title')}>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the form only hears Enter from the fields inside it */}
      <form onSubmit={(event) => void submit(event)} onKeyDown={onEnter} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('transfers:receive.hint')}</p>
        {failure && <Alert>{failure}</Alert>}
        {/* Nothing changes while it is sent: what was typed meanwhile would be neither in what was received nor on the form after it. */}
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {view.lines.map((line) => {
            const name = displayName(line.item, locale);
            const below = isBelow(qtys[line.id] ?? '', line.sentQty);
            return (
              <div key={line.id} className={`space-y-1 rounded-control p-2 ${below ? 'border border-danger-700 bg-danger-50' : ''}`} data-short={below ? 'true' : undefined}>
                <Field
                  id={`receive-${line.id}`}
                  label={t('transfers:receive.qty', { name: `⁨${name}⁩` })}
                  hint={formatQtyUnit(line.sentQty, line.item.unit, locale)}
                  error={bad.has(line.id) ? t('transfers:receive.errors.receivedQty') : undefined}
                  invalid={below}
                  required
                >
                  <Input
                    ltr
                    className="min-h-11"
                    inputMode="decimal"
                    enterKeyHint="next"
                    value={qtys[line.id] ?? ''}
                    onChange={(event) => { commandId.current = null; setQtys((all) => ({ ...all, [line.id]: westernDigits(event.target.value) })); }}
                  />
                </Field>
                {below && <p className="text-xs font-semibold text-danger-700">{t('transfers:receive.belowSent')}</p>}
              </div>
            );
          })}
          <Field id="receive-date" label={t('transfers:receive.date')} error={dateBad ? t('transfers:receive.errors.occurredAt') : undefined} required>
            <Input ltr type="date" className="min-h-11" value={date} max={dayInZone(new Date(), timeZone)} onChange={(event) => { commandId.current = null; setDate(event.target.value); }} />
          </Field>
        </fieldset>
        <ReadOnlyReason />
        <Button id="receive-submit" type="submit" writes loading={saving} className="min-h-11 w-full">{t('transfers:receive.confirm')}</Button>
      </form>
      {guard}
    </Card>
  );
}

/**
 * D-239: what has arrived since a short receipt. Only the short lines, each filled with what is missing; a line left at 0
 * is not sent. Received online only: without a signal the form stays, with its button off. When the transfer is read again
 * and something else is missing, what was typed stays and the rest follows the new figures.
 */
function RestForm({ view, offline, onAttempt, onReceived, onMoved, onStale }: {
  view: TransferView;
  offline: boolean;
  /** Before each send, refused ones too: what an earlier send said no longer stands. */
  onAttempt: () => void;
  onReceived: (next: TransferView) => void;
  /** The transfer was read again, and something else is missing than the form showed. */
  onMoved: () => void;
  /** The transfer is no longer what the form shows: says why, and has the page read again. */
  onStale: (why: string) => void;
}) {
  const { t, i18n } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const userId = useAuth().session?.user.id;
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const timeZone = useCompanyTimeZone();
  const short = view.lines.filter((l) => l.shortQty !== null && dec(l.shortQty).greaterThan(0));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const qtyOf = (l: TransferLineView) => typed[l.id] ?? l.shortQty!;
  const [date, setDate] = useState(() => dayInZone(new Date(), timeZone));
  /** As in ReceiveForm: kept until the form is edited, so sending it again after a lost answer is one receipt. */
  const commandId = useRef<string | null>(null);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [dateBad, setDateBad] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useFocusBack(saving, 'rest-submit');
  const { guard } = useUnsavedChanges(short.some((l) => qtyOf(l) !== l.shortQty));

  const missing = view.lines.map((l) => l.shortQty).join();
  const shown = useRef(missing);
  useEffect(() => {
    if (shown.current === missing) return;
    shown.current = missing;
    onMoved();
  }, [missing, onMoved]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline) return;
    onAttempt();
    setFailure(null);
    const arrived = short.filter((l) => !/^0*(\.0*)?$/.test(qtyOf(l).trim()));
    const body = {
      occurredAt: instantFor(date, new Date(), timeZone),
      // With the figure shown: a send edited after a lost answer must not be added to the one that did land.
      lines: arrived.map((l) => ({ lineId: l.id, qty: qtyOf(l).trim(), missingQty: l.shortQty! })),
    };
    const issues = receiveRestSchema.safeParse(body).error?.issues ?? [];
    const invalid = new Set(arrived.filter((l, i) => isAbove(qtyOf(l), l.shortQty!) || issues.some((s) => s.path[0] === 'lines' && s.path[1] === i)).map((l) => l.id));
    const early = view.receivedAt !== null && date < dayInZone(view.receivedAt, timeZone);
    const invalidDate = early || issues.some((s) => s.path[0] === 'occurredAt');
    setBad(invalid);
    setDateBad(invalidDate);
    if (arrived.length === 0) setFailure(t('transfers:rest.none'));
    if (arrived.length === 0 || invalid.size > 0 || invalidDate) return;

    setSaving(true);
    commandId.current ??= newId();
    try {
      onReceived(await api.receiveRest(view.id, { ...body, clientCommandId: commandId.current }, userId ? { expectUserId: userId } : undefined));
    } catch (error) {
      const fields = serverFields(error);
      const code = error instanceof ApiError ? error.code : null;
      if (fields.some((f) => f.path.startsWith('lines.'))) onStale(t('transfers:rest.changed'));
      else if (code === ERROR_CODES.TRANSFER_NOT_SHORT || code === ERROR_CODES.TRANSFER_LINES_MISMATCH) onStale(forError(error));
      else if (fields.some((f) => f.path === 'occurredAt')) setDateBad(true);
      else setFailure(forError(error));
      setSaving(false);
    }
  }

  return (
    <Card title={t('transfers:rest.title')}>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the form only hears Enter from the fields inside it */}
      <form onSubmit={(event) => void submit(event)} onKeyDown={onEnter} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('transfers:rest.hint')}</p>
        {failure && <Alert>{failure}</Alert>}
        {/* As in ReceiveForm: off while it is sent, or an edit made meanwhile would be dropped with the form (D-239). */}
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {short.map((line) => (
            <Field
              key={line.id}
              id={`rest-${line.id}`}
              label={t('transfers:rest.qty', { name: `\u2068${displayName(line.item, locale)}\u2069` })}
              hint={t('transfers:rest.missing', { qty: formatQtyUnit(line.shortQty!, line.item.unit, locale) })}
              error={bad.has(line.id) ? t('transfers:rest.errors.qty') : undefined}
            >
              <Input
                ltr
                className="min-h-11"
                inputMode="decimal"
                enterKeyHint="next"
                value={qtyOf(line)}
                onChange={(event) => { commandId.current = null; setTyped((all) => ({ ...all, [line.id]: westernDigits(event.target.value) })); }}
              />
            </Field>
          ))}
          <Field id="rest-date" label={t('transfers:receive.date')} error={dateBad ? t('transfers:rest.errors.occurredAt') : undefined} required>
            <Input
              ltr
              type="date"
              className="min-h-11"
              value={date}
              min={view.receivedAt ? dayInZone(view.receivedAt, timeZone) : undefined}
              max={dayInZone(new Date(), timeZone)}
              onChange={(event) => { commandId.current = null; setDate(event.target.value); }}
            />
          </Field>
        </fieldset>
        <ReadOnlyReason />
        {offline && <p role="status" className="text-sm text-warning-700">{t('transfers:rest.offline')}</p>}
        <Button id="rest-submit" type="submit" writes loading={saving} disabled={offline} className="min-h-11 w-full">{t('transfers:rest.title')}</Button>
      </form>
      {guard}
    </Card>
  );
}

/** Cancel with a reason; mounted only while wanted. */
function CancelDialog({ transferId, onClose, onCancelled, onStale }: {
  transferId: string;
  onClose: () => void;
  onCancelled: (next: TransferView) => void;
  onStale: () => void;
}) {
  const { t } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const text = reason.trim();
    if (!isValidReason(text)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setSaving(true);
    try {
      onCancelled(await api.cancelTransfer(transferId, { reason: text }));
    } catch (error) {
      setFailure(forError(error));
      setSaving(false);
      if (error instanceof ApiError && error.code === ERROR_CODES.TRANSFER_NOT_IN_TRANSIT) onStale();
    }
  }

  return (
    <Dialog open onClose={onClose} title={t('transfers:cancel.title')}>
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
        <p className="text-sm text-ink-muted">{t('transfers:cancel.body')}</p>
        {failure && <Alert>{failure}</Alert>}
        <Field id="cancel-reason" label={t('transfers:cancel.reason')} error={invalid ? t('transfers:cancel.reasonInvalid') : undefined} required>
          <Input className="min-h-11" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <ReadOnlyReason />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={onClose}>{t('transfers:cancel.keep')}</Button>
          <Button type="submit" writes loading={saving} className="min-h-11">{t('transfers:cancel.confirm')}</Button>
        </div>
      </form>
    </Dialog>
  );
}
