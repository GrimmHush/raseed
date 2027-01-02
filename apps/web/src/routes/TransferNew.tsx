import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { dayInZone, dispatchTransferSchema, formatQtyUnit, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { useApi, type ItemSummary, type Project, type TransferProjectRef } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { serverFields, useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ItemPicker } from '../components/ItemPicker';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { earliestAllowedDay, instantFor } from '../components/movementBody';
import { newId } from '../auth/deviceId';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorSummary } from '../components/ui/ErrorSummary';
import { blurIntoSubmit, useChangedFields, useRecheck } from '../components/ui/formValidation';
import { Field } from '../components/ui/Field';
import { FieldError } from '../components/ui/FieldError';
import { Input } from '../components/ui/Input';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { useFocusBack } from '../components/ui/useFocusBack';
import { LoadingStatus } from '../components/ui/LoadingStatus';

interface Line { key: number; item: ItemSummary | null; qty: string }

/** Where an error can be shown: a form field, or a line (by key). */
interface Errors {
  fromProjectId?: true;
  toProjectId?: true;
  occurredAt?: true;
  docNo?: true;
  note?: true;
  lines?: 'duplicate' | 'none';
  line: Record<number, { item?: true; qty?: true }>;
}

/** Maps zod issue paths (client side) and server 422 field paths (the same shape) onto the form. */
function toErrors(fields: { path: string }[], lines: Line[]): Errors {
  const errors: Errors = { line: {} };
  for (const { path } of fields) {
    const [head, index, leaf] = path.split('.');
    if (head === 'lines') {
      const line = index !== undefined ? lines[Number(index)] : undefined;
      if (line && leaf === 'qty') errors.line[line.key] = { ...errors.line[line.key], qty: true };
      else if (line && leaf === 'itemId') errors.line[line.key] = { ...errors.line[line.key], item: true };
      else errors.lines = lines.length === 0 ? 'none' : 'duplicate';
    } else if (head === 'fromProjectId' || head === 'toProjectId' || head === 'occurredAt' || head === 'docNo' || head === 'note') {
      errors[head] = true;
    }
  }
  return errors;
}

type FormField = 'fromProjectId' | 'toProjectId' | 'occurredAt' | 'docNo' | 'note';

/** The control ids whose blur is checked (the free fields; lines validate on submit only), and the error each owns. */
const BLUR_FIELD_OF_ID: Record<string, FormField> = {
  'transfer-date': 'occurredAt',
  'transfer-docno': 'docNo',
  'transfer-note': 'note',
};

const hasErrors = (e: Errors) => Object.keys(e).some((k) => k !== 'line') || Object.keys(e.line).length > 0;

/**
 * Dispatches stock from one project to another. The source is the storekeeper's home project (fixed) or a stores
 * manager's choice; the destination is any other active project. Every item line shows the stock available at the
 * source, the same early warning the entry screen gives. The shared schema decides what is valid, including that an
 * item appears once; the server decides what is allowed.
 */
export function TransferNew() {
  const { t } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const { session } = useAuth();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [backdateLimitDays, setBackdateLimitDays] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A storekeeper's destinations depend only on their home project, so they are read beside the project list, not after
  // it (no waterfall). Handed to the form once it mounts; a retry starts the read again.
  const prefetchRef = useRef<DestinationsPrefetch | null>(null);
  const signedIn = session !== null;
  const role = session?.user.role;
  const home = session?.user.homeProjectId;

  useEffect(() => {
    // Nothing is read for a signed-out page, so the reads start together once the role is known (and only once).
    if (!signedIn) return;
    let live = true;
    if (role === Role.STOREKEEPER && home) {
      const list = api.transferDestinations(home);
      // The form shows a failure through its own handler; this keeps a list that fails first from being unhandled.
      list.catch(() => undefined);
      prefetchRef.current = { fromId: home, list };
    } else {
      prefetchRef.current = null;
    }
    api.me().then((me) => { if (live) setBackdateLimitDays(me.company.backdateLimitDays); }).catch(() => undefined);
    api.listProjects().then(
      ({ projects: list }) => { if (live) { setProjects(list.filter((p) => p.status === ProjectStatus.ACTIVE)); setLoadError(null); } },
      (failure) => { if (live) setLoadError(forError(failure)); },
    );
    return () => { live = false; };
  }, [api, forError, attempt, signedIn, role, home]);

  return (
    <AppShell>
      <Page width="form">
        <Link to="/transfers" className={BACK_LINK}>
          {t('transfers:detail.back')}
        </Link>
        <PageHeader title={t('transfers:new.title')} />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="secondary" className="min-h-11" onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {!projects && !loadError && <LoadingStatus shape="form" rows={5} />}
        {session && projects && <Card><DispatchForm projects={projects} backdateLimitDays={backdateLimitDays} prefetched={prefetchRef.current} /></Card>}
      </Page>
    </AppShell>
  );
}

/** The problems shown that a fresh check still finds; nothing is added. */
function stillWrong(shown: Errors, fresh: Errors): Errors {
  const next: Errors = { line: {} };
  for (const key of Object.keys(shown).filter((k) => k !== 'line' && k !== 'lines') as FormField[]) if (shown[key] && fresh[key]) next[key] = true;
  if (shown.lines && fresh.lines) next.lines = fresh.lines;
  for (const [key, line] of Object.entries(shown.line)) {
    const now = fresh.line[Number(key)];
    const kept = { ...(line?.item && now?.item ? { item: true as const } : {}), ...(line?.qty && now?.qty ? { qty: true as const } : {}) };
    if (Object.keys(kept).length > 0) next.line[Number(key)] = kept;
  }
  return next;
}

/** A destinations read the page started for this source, used once by the form (the same shape as ItemCard's prefetch). */
interface DestinationsPrefetch { fromId: string; list: Promise<TransferProjectRef[]> }

/** Each line's picker and quantity carry the line's own ids, so the summary can link to the right one. */
const pickerId = (key: number) => `transfer-item-${key}`;
const qtyId = (key: number) => `transfer-qty-${key}`;
const ADD_LINE_ID = 'transfer-add-line';
const SUBMIT_ID = 'transfer-submit';

let nextKey = 1;
const emptyLine = (): Line => ({ key: nextKey++, item: null, qty: '' });

function DispatchForm({ projects, backdateLimitDays, prefetched }: { projects: Project[]; backdateLimitDays: number | null; prefetched: DestinationsPrefetch | null }) {
  const { t } = useTranslation(['transfers', 'common']);
  const api = useApi();
  const navigate = useNavigate();
  const { session } = useAuth();
  const { forError } = useErrorText();
  const role = session?.user.role;
  const home = session?.user.homeProjectId ?? '';
  const fixedSource = role === Role.STOREKEEPER;

  const [fromId, setFromId] = useState(fixedSource ? home : projects.length === 1 ? projects[0]!.id : '');
  const [toId, setToId] = useState('');
  const timeZone = useCompanyTimeZone();
  const [date, setDate] = useState(() => dayInZone(new Date(), timeZone));
  const [docNo, setDocNo] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<Line[]>(() => [emptyLine()]);
  const [errors, setErrors] = useState<Errors>({ line: {} });
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useFocusBack(saving, SUBMIT_ID);
  // M22 Task 3: a failed submit shows the summary (focused by the counter); blur checks only a field the user changed.
  const [summaryShown, setSummaryShown] = useState(false);
  const [submitCount, setSubmitCount] = useState(0);
  const { markChanged, takeChanged, clear: clearChanged } = useChangedFields<FormField>();
  // Not derived from `projects`: a storekeeper's own project list holds only the home project.
  const [destinations, setDestinations] = useState<TransferProjectRef[]>([]);
  // M22 Task 5: leaving with a header field changed from how the form opened, or a line begun, asks first.
  const [opened] = useState(() => ({ fromId, date }));
  const dirty = fromId !== opened.fromId || toId !== '' || date !== opened.date || docNo !== '' || note !== ''
    || lines.some((l) => l.item !== null || l.qty !== '');
  const { allowLeave, guard } = useUnsavedChanges(dirty);
  const [destinationsLoaded, setDestinationsLoaded] = useState(false);

  // Taken when the form mounts: the page's later prefetch (a retry) is not this form's to replay.
  const prefetch = useRef(prefetched);
  const prefetchUsed = useRef(false);

  useEffect(() => {
    let live = true;
    setDestinations([]);
    setDestinationsLoaded(false);
    if (!fromId) return;
    const early = prefetch.current;
    // The read the page already started answers the first run for its own source; any other source reads afresh.
    const read = early && !prefetchUsed.current && early.fromId === fromId ? early.list : api.transferDestinations(fromId);
    prefetchUsed.current = true;
    read.then(
      (list) => { if (live) { setDestinations(list); setDestinationsLoaded(true); } },
      (failure) => { if (live) setFormError(forError(failure)); },
    );
    return () => { live = false; };
  }, [api, forError, fromId]);

  const source = projects.find((p) => p.id === fromId);
  const earliest = role !== Role.STORES_MANAGER && backdateLimitDays !== null ? earliestAllowedDay(new Date(), backdateLimitDays, timeZone) : undefined;
  // One empty line at a time: its picker is the only search box on the page.
  const canAdd = lines.every((l) => l.item !== null);

  /** A line added by hand is the one filled in next. */
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => { if (added !== null) document.getElementById(pickerId(added))?.focus(); }, [added]);
  function addLine() {
    const line = emptyLine();
    setLines((all) => [...all, line]);
    setAdded(line.key);
  }

  /** Enter in a quantity goes on to the next line, or to Add item: a transfer usually has more, and only its button sends it. */
  function nextFrom(event: KeyboardEvent<HTMLInputElement>, next: Line | undefined) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (event.repeat) return;
    document.getElementById(!next ? ADD_LINE_ID : next.item ? qtyId(next.key) : pickerId(next.key))?.focus();
  }

  // One id per submit (D-126, C11): a retry of the same form reuses it, so a dispatch whose answer was lost is not made twice;
  // any edit makes it a different transfer and drops the id.
  const commandId = useRef<string | null>(null);
  // M32 ruling 5: a message shown goes at the edit that puts it right; one that is still true, or new, waits for the submit.
  const refusedByServer = useRef(false);
  const recheck = useRecheck<null>(() => {
    // A server's refusal is not for this check to take away: the client saw nothing wrong with the value.
    if (!hasErrors(errors) || refusedByServer.current) return;
    const parsed = parseForm();
    const fresh = parsed.success ? { line: {} } as Errors : toErrors(parsed.error.issues.map((i) => ({ path: i.path.join('.') })), lines);
    setErrors((current) => stillWrong(current, fresh));
  });
  const touch = () => { commandId.current = null; setFormError(null); recheck(null); };
  const patch = (key: number, change: Partial<Line>) => { setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l))); touch(); };

  /** The one parse both submit and blur run, so a blur says what submit would. A line without an item parses as a blank id. */
  function parseForm() {
    return dispatchTransferSchema.safeParse({
      fromProjectId: fromId,
      toProjectId: toId,
      occurredAt: instantFor(date, new Date(), timeZone),
      docNo: docNo.trim() || undefined,
      note: note.trim() || undefined,
      lines: lines.map((l) => ({ itemId: l.item?.id ?? '', qty: l.qty.trim() })),
    });
  }

  /** Shows field errors from a submit and hands focus to the summary. */
  function failWith(mapped: Errors) {
    setErrors(mapped);
    setSummaryShown(true);
    setSubmitCount((n) => n + 1);
  }

  function onBlur(event: FocusEvent<HTMLFormElement>) {
    if (blurIntoSubmit(event)) return;
    const field = BLUR_FIELD_OF_ID[(event.target as HTMLElement).id];
    // Only a field edited since its last check: tabbing past an untouched one says nothing.
    if (!field || !takeChanged(field)) return;
    const parsed = parseForm();
    const fresh = parsed.success ? undefined : toErrors(parsed.error.issues.map((i) => ({ path: i.path.join('.') })), lines)[field];
    setErrors((current) => {
      const next = { ...current };
      if (fresh) next[field] = true;
      else delete next[field];
      return next;
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSummaryShown(false);
    clearChanged();
    refusedByServer.current = false;

    const parsed = parseForm();
    if (!parsed.success) {
      failWith(toErrors(parsed.error.issues.map((i) => ({ path: i.path.join('.') })), lines));
      return;
    }
    setErrors({ line: {} });
    setSaving(true);
    try {
      commandId.current ??= newId();
      const created = await api.dispatchTransfer({
        clientCommandId: commandId.current,
        fromProjectId: fromId,
        toProjectId: toId,
        occurredAt: instantFor(date, new Date(), timeZone),
        ...(docNo.trim() ? { docNo: docNo.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        lines: lines.map((l) => ({ itemId: l.item!.id, qty: l.qty.trim() })),
      });
      allowLeave();
      void navigate(`/transfers/${created.id}`);
    } catch (failure) {
      const mapped = toErrors(serverFields(failure), lines);
      refusedByServer.current = hasErrors(mapped);
      if (hasErrors(mapped)) failWith(mapped);
      else setFormError(forError(failure));
      setSaving(false);
    }
  }

  const fieldError = (key: FormField) => (errors[key] ? t(`transfers:new.errors.${key}`) : undefined);

  // In form order, one entry per shown error; a line's item and quantity link to that line's controls.
  const linesMessage = errors.lines ? t(errors.lines === 'none' ? 'transfers:new.errors.noLines' : 'transfers:new.errors.lines') : undefined;
  const first = lines[0];
  // A problem of the list as a whole links to the first line's first empty control (never the add button, which is
  // disabled while a line is empty); a repeated item links to the first line's quantity.
  const linesFieldId = !first ? undefined : errors.lines === 'none' ? (first.item ? qtyId(first.key) : pickerId(first.key)) : qtyId(first.key);
  const summary = summaryShown
    ? [
        ...(['fromProjectId', 'toProjectId', 'occurredAt', 'docNo', 'note'] as const).flatMap((key) => {
          const message = fieldError(key);
          // A storekeeper's source is fixed text, not a control: its entry has nothing to link to.
          const fieldId = { fromProjectId: fixedSource ? undefined : 'transfer-from', toProjectId: 'transfer-to', occurredAt: 'transfer-date', docNo: 'transfer-docno', note: 'transfer-note' }[key];
          return message ? [{ fieldId, message }] : [];
        }),
        ...(linesMessage ? [{ fieldId: linesFieldId, message: linesMessage }] : []),
        ...lines.flatMap((line) => [
          ...(errors.line[line.key]?.item ? [{ fieldId: pickerId(line.key), message: t('transfers:new.errors.item') }] : []),
          ...(errors.line[line.key]?.qty ? [{ fieldId: qtyId(line.key), message: t('transfers:new.errors.qty') }] : []),
        ]),
      ]
    : [];

  return (
    <>
    <form onSubmit={(event) => void onSubmit(event)} onBlur={onBlur} noValidate className="space-y-5">
      <ErrorSummary id="transfer-form-errors" errors={summary} focusKey={submitCount} />
      {/* Nothing changes while it is sent: what was typed meanwhile would not be in the transfer (D-246). */}
      <fieldset disabled={saving} className="min-w-0 space-y-5">
        {fixedSource ? (
          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-ink">{t('transfers:new.source')}</p>
            <p className="min-h-11 rounded-control border border-slate-200 bg-surface px-3 py-2.5 text-base"><bdi>{source?.name ?? ''}</bdi></p>
          </div>
        ) : (
          <>
            <SelectField
              id="transfer-from"
              label={t('transfers:new.source')}
              required
              error={fieldError('fromProjectId')}
              className="min-h-11"
              value={fromId}
              onChange={(event) => {
                setFromId(event.target.value);
                if (event.target.value === toId) setToId('');
                // A line's available quantity is the source's, so the lines start over with a new source.
                setLines([emptyLine()]);
                touch();
              }}
            >
              <option value="">{t('transfers:new.sourcePlaceholder')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SelectField>
          </>
        )}

        <SelectField id="transfer-to" label={t('transfers:new.destination')} required error={fieldError('toProjectId')} className="min-h-11" value={toId} onChange={(event) => { setToId(event.target.value); touch(); }}>
          <option value="">{t('transfers:new.destinationPlaceholder')}</option>
          {destinations.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        {destinationsLoaded && destinations.length === 0 && <p className="text-sm text-ink-muted">{t('transfers:new.noDestinations')}</p>}

        <Field id="transfer-date" label={t('transfers:new.date')} required error={fieldError('occurredAt')}>
          <Input ltr type="date" className="min-h-11" value={date} min={earliest} max={dayInZone(new Date(), timeZone)} onChange={(event) => { markChanged('occurredAt'); setDate(event.target.value); touch(); }} />
        </Field>
        <Field id="transfer-docno" label={t('transfers:new.docNo')} error={fieldError('docNo')}>
          <Input className="min-h-11" value={docNo} onChange={(event) => { markChanged('docNo'); setDocNo(event.target.value); touch(); }} />
        </Field>
        <Field id="transfer-note" label={t('transfers:new.note')} error={fieldError('note')}>
          <Input className="min-h-11" value={note} onChange={(event) => { markChanged('note'); setNote(event.target.value); touch(); }} />
        </Field>

        <fieldset className="min-w-0 space-y-4">
          <legend className="text-sm font-semibold text-ink">{t('transfers:new.lines')}</legend>
          {errors.lines && <FieldError role="alert">{t(errors.lines === 'none' ? 'transfers:new.errors.noLines' : 'transfers:new.errors.lines')}</FieldError>}
          {lines.map((line, index) => (
            <LineRow
              key={line.key}
              n={index + 1}
              line={line}
              fromId={fromId}
              error={errors.line[line.key]}
              canRemove={lines.length > 1}
              onItem={(item) => patch(line.key, { item })}
              onQty={(qty) => patch(line.key, { qty })}
              onEnter={(event) => nextFrom(event, lines[index + 1])}
              onRemove={() => { setLines((all) => all.filter((l) => l.key !== line.key)); touch(); }}
            />
          ))}
          <Button id={ADD_LINE_ID} variant="secondary" className="min-h-11" disabled={!canAdd} onClick={addLine}>
            {t('transfers:new.addLine')}
          </Button>
        </fieldset>
      </fieldset>

      {formError && <Alert>{formError}</Alert>}
      <ReadOnlyReason />
      <Button id={SUBMIT_ID} type="submit" writes loading={saving} className="min-h-11 w-full">{t('transfers:new.submit')}</Button>
    </form>
    {guard}
    </>
  );
}

function LineRow({ n, line, fromId, error, canRemove, onItem, onQty, onEnter, onRemove }: {
  n: number;
  line: Line;
  fromId: string;
  error: { item?: true; qty?: true } | undefined;
  canRemove: boolean;
  onItem: (item: ItemSummary | null) => void;
  onQty: (qty: string) => void;
  onEnter: (event: KeyboardEvent<HTMLInputElement>) => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation('transfers');
  const api = useApi();
  const locale = i18n.language as LocaleValue;
  const [cached, setCached] = useState<{ key: string; qty: string } | null>(null);
  const latest = useRef(0);
  const itemId = line.item?.id;

  // The same early warning MovementEntry shows: a cached balance, never a decision.
  useEffect(() => {
    const run = ++latest.current;
    if (!itemId || !fromId) {
      setCached(null);
      return;
    }
    api.stockBalance(itemId, fromId).then(
      (balance) => { if (run === latest.current) setCached({ key: `${itemId}:${fromId}`, qty: balance.qty }); },
      () => { if (run === latest.current) setCached(null); },
    );
  }, [api, itemId, fromId]);
  const available = line.item && cached?.key === `${line.item.id}:${fromId}` ? cached.qty : null;

  return (
    <div className="space-y-3 rounded-control border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">{t('transfers:new.line', { n })}</p>
        {canRemove && (
          <Button variant="ghost" className="min-h-11" aria-label={t('transfers:new.removeLine', { n })} onClick={onRemove}>
            &times;
          </Button>
        )}
      </div>
      <div>
        <ItemPicker inputId={pickerId(line.key)} nextId={qtyId(line.key)} required selected={line.item} onSelect={onItem} onClear={() => onItem(null)} error={error?.item ? t('transfers:new.errors.item') : undefined} />
        {/* Said when it arrives: the focus is in the quantity by then, past it. */}
        <div aria-live="polite">
          {line.item && available !== null && (
            <p className="mt-3 text-sm font-semibold text-ink">
              {t('transfers:new.available', { qty: formatQtyUnit(available, line.item.unit, locale) })}
            </p>
          )}
        </div>
      </div>
      <Field id={qtyId(line.key)} label={t('transfers:new.qty')} required error={error?.qty ? t('transfers:new.errors.qty') : undefined}>
        <Input ltr className="min-h-11" inputMode="decimal" value={line.qty} enterKeyHint="next" onKeyDown={onEnter} onChange={(event) => onQty(westernDigits(event.target.value))} />
      </Field>
    </div>
  );
}
