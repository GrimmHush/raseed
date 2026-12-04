import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import { dayInZone, dec, ERROR_CODES, formatMoney, formatQty, receiveTransferSchema, Role, SyncCommandType, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type TransferLineView, type TransferView } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { newId } from '../auth/deviceId';
import { serverFields, useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { displayName } from '../components/itemName';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { instantFor, isValidReason, nearBackdateLimit } from '../components/movementBody';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { isNetworkFailure, transferFromCache, useCacheRead } from '../offline/cache';
import { useOffline } from '../offline/OfflineProvider';
import { listMine, onOutboxChange } from '../offline/outbox';
import { readReference } from '../offline/reference';
import { useDirtyForm } from '../pwa/dirtyForm';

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
 * One transfer: header, lines, and what the reader may do (`canReceive`, `canCancel`: the server's verdicts, never
 * re-derived here). Every value, including the short quantity and its value, is shown as the server sent it.
 *
 * Offline (D-046): in offline mode, or when the read fails with NETWORK, an incoming DISPATCHED transfer opens from
 * the reference cache, its cached `canReceive` trusted. A receipt is then queued as TRANSFER_RECEIVE, and once one is
 * queued for this transfer the form is not offered again. Cancelling needs the server and is not offered offline.
 */
export function TransferDetail() {
  const { id = '' } = useParams();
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
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await read(() => api.getTransfer(id), (reference) => transferFromCache(reference, id)));
      setLoadError(null);
    } catch (failure) {
      setLoadError(isNetworkFailure(failure) ? t('offline:transfer.notCached') : forError(failure));
    }
  }, [api, forError, id, read, t]);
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
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-3xl space-y-5 p-4 sm:p-6">
        <Link to="/transfers" className="inline-block min-h-11 py-2.5 text-sm font-semibold text-brand-700 underline">{t('transfers:detail.back')}</Link>
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {notice && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{notice}</p>}
        {queued && (
          <div role="status" className="space-y-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">
            <p>{t('offline:queued.saved')}</p>
            {queuedBackdate && <p className="font-semibold text-amber-900">{t('offline:queued.backdate')}</p>}
          </div>
        )}
        {view && (
          <>
            <Header view={view} locale={locale} />
            <LinesTable view={view} locale={locale} />
            {view.canReceive && !queued && (
              <ReceiveForm
                view={view}
                onReceived={(next) => { setView(next); setNotice(t('transfers:receive.done')); }}
                onQueued={(backdate) => { setQueuedBackdate(backdate); setQueued(true); }}
                onStale={() => void load()}
              />
            )}
            {view.canCancel && !offline && (
              <Button variant="ghost" writes className="min-h-11 text-red-700" onClick={() => setCancelling(true)}>{t('transfers:cancel.open')}</Button>
            )}
            {cancelling && (
              <CancelDialog
                transferId={view.id}
                onClose={() => setCancelling(false)}
                onCancelled={(next) => { setCancelling(false); setView(next); }}
                onStale={() => { setCancelling(false); void load(); }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Header({ view, locale }: { view: TransferView; locale: LocaleValue }) {
  const { t } = useTranslation('transfers');
  const timeZone = useCompanyTimeZone();
  const row = (label: string, value: string | null) =>
    value ? (
      <div className="flex flex-wrap gap-x-2">
        <dt className="font-semibold text-slate-700">{label}</dt>
        <dd className="text-slate-900"><bdi>{value}</bdi></dd>
      </div>
    ) : null;
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-slate-900">{t('detail.title')}</h1>
        <TransferStatusBadge status={view.status} discrepancyValue={view.hasDiscrepancy ? view.discrepancyValue : undefined} />
      </div>
      <dl className="space-y-1 text-sm">
        {row(t('detail.from'), view.from.name)}
        {row(t('detail.to'), view.to.name)}
        {row(t('detail.date'), dayInZone(view.occurredAt, timeZone))}
        {row(t('detail.docNo'), view.docNo)}
        {row(t('detail.note'), view.note)}
        {row(t('detail.dispatchedBy'), view.dispatchedBy.name)}
        {row(t('detail.receivedAt'), view.receivedAt ? dayInZone(view.receivedAt, timeZone) : null)}
        {row(t('detail.receivedBy'), view.receivedBy?.name ?? null)}
        {row(t('detail.cancelledAt'), view.cancelledAt ? dayInZone(view.cancelledAt, timeZone) : null)}
        {row(t('detail.cancelReason'), view.cancelReason)}
        {view.hasDiscrepancy && row(t('detail.discrepancy'), formatMoney(view.discrepancyValue, locale))}
      </dl>
    </section>
  );
}

function LinesTable({ view, locale }: { view: TransferView; locale: LocaleValue }) {
  const { t } = useTranslation('transfers');
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-bold text-slate-900">{t('detail.lines')}</h2>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-start text-slate-600">
            <tr>
              <th scope="col" className="px-3 py-2 text-start font-semibold">{t('detail.item')}</th>
              <th scope="col" className="px-3 py-2 text-end font-semibold">{t('detail.sent')}</th>
              <th scope="col" className="px-3 py-2 text-end font-semibold">{t('detail.received')}</th>
              <th scope="col" className="px-3 py-2 text-end font-semibold">{t('detail.short')}</th>
              <th scope="col" className="px-3 py-2 text-end font-semibold">{t('detail.shortValue')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {view.lines.map((line) => <LineRow key={line.id} line={line} locale={locale} />)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LineRow({ line, locale }: { line: TransferLineView; locale: LocaleValue }) {
  const { t } = useTranslation('transfers');
  const short = line.shortQty !== null && dec(line.shortQty).greaterThan(0);
  const qty = (value: string | null) => (value === null ? '' : <><bdi>{formatQty(value, locale)}</bdi> <bdi>{line.item.unit}</bdi></>);
  return (
    <tr className={short ? 'bg-red-50' : undefined}>
      <td className="px-3 py-2">
        <bdi className="block font-mono text-xs font-semibold text-slate-900">{line.item.code}</bdi>
        <bdi className="block text-slate-700">{displayName(line.item, locale)}</bdi>
      </td>
      <td className="px-3 py-2 text-end tabular-nums">{qty(line.sentQty)}</td>
      <td className="px-3 py-2 text-end tabular-nums">{line.receivedQty === null ? <span className="text-slate-500">{t('detail.notYet')}</span> : qty(line.receivedQty)}</td>
      <td className={`px-3 py-2 text-end tabular-nums ${short ? 'font-semibold text-red-700' : ''}`}>{line.shortQty === null ? '' : qty(line.shortQty)}</td>
      <td className={`px-3 py-2 text-end tabular-nums ${short ? 'font-semibold text-red-700' : ''}`}>{line.shortValue === null ? '' : formatMoney(line.shortValue, locale)}</td>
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
  useDirtyForm(view.lines.some((l) => qtys[l.id] !== l.sentQty));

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
      if (offlineCtx && isNetworkFailure(error)) {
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
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="text-lg font-bold text-slate-900">{t('transfers:receive.title')}</h2>
      <p className="text-sm text-slate-600">{t('transfers:receive.hint')}</p>
      {failure && <Alert>{failure}</Alert>}
      {view.lines.map((line) => {
        const name = displayName(line.item, locale);
        const below = isBelow(qtys[line.id] ?? '', line.sentQty);
        return (
          <div key={line.id} className={`space-y-1 rounded-lg p-2 ${below ? 'border border-red-300 bg-red-50' : ''}`} data-short={below ? 'true' : undefined}>
            <Field
              id={`receive-${line.id}`}
              label={t('transfers:receive.qty', { name: `⁨${name}⁩` })}
              hint={`${formatQty(line.sentQty, locale)} ${line.item.unit}`}
              error={bad.has(line.id) ? t('transfers:receive.errors.receivedQty') : undefined}
              invalid={below}
            >
              <Input
                ltr
                className="min-h-11"
                inputMode="decimal"
                value={qtys[line.id] ?? ''}
                onChange={(event) => { commandId.current = null; setQtys((all) => ({ ...all, [line.id]: westernDigits(event.target.value) })); }}
              />
            </Field>
            {below && <p className="text-xs font-semibold text-red-700">{t('transfers:receive.belowSent')}</p>}
          </div>
        );
      })}
      <Field id="receive-date" label={t('transfers:receive.date')} error={dateBad ? t('transfers:receive.errors.occurredAt') : undefined}>
        <Input ltr type="date" className="min-h-11" value={date} max={dayInZone(new Date(), timeZone)} onChange={(event) => { commandId.current = null; setDate(event.target.value); }} />
      </Field>
      <ReadOnlyReason />
      <Button type="submit" writes loading={saving} className="min-h-11 w-full">{t('transfers:receive.confirm')}</Button>
    </form>
  );
}

/** Cancel with a reason, as a native modal <dialog> (the VoidDialog pattern): mounted only while wanted, never closed by an effect cleanup. */
function CancelDialog({ transferId, onClose, onCancelled, onStale }: {
  transferId: string;
  onClose: () => void;
  onCancelled: (next: TransferView) => void;
  onStale: () => void;
}) {
  const { t } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // No close() in a cleanup: StrictMode runs it between its two mounts, and the resulting close event
    // would report a closing the user never asked for.
  }, []);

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
    <dialog
      ref={ref}
      aria-labelledby="cancel-transfer-title"
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-slate-200 p-0 text-start shadow-xl backdrop:bg-slate-900/40"
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4 p-5">
        <h2 id="cancel-transfer-title" className="text-lg font-bold text-slate-900">{t('transfers:cancel.title')}</h2>
        <p className="text-sm text-slate-600">{t('transfers:cancel.body')}</p>
        {failure && <Alert>{failure}</Alert>}
        <Field id="cancel-reason" label={t('transfers:cancel.reason')} error={invalid ? t('transfers:cancel.reasonInvalid') : undefined}>
          <Input className="min-h-11" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <ReadOnlyReason />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="min-h-11" onClick={() => ref.current?.close()}>{t('transfers:cancel.keep')}</Button>
          <Button type="submit" writes loading={saving} className="min-h-11">{t('transfers:cancel.confirm')}</Button>
        </div>
      </form>
    </dialog>
  );
}
