import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck } from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  CustomFieldEntity, dayInZone, ERROR_CODES, formatQtyUnit, MOVEMENT_LINES_MAX, MovementType, Role, SyncCommandType, type LocaleValue,
} from '@raseed/shared';
import { ApiError, isGatewayError } from '../api/client';
import { useApi, type IssueLinesBody, type ItemSummary, type Project, type ReceiptLinesBody } from '../api/queries';
import { useAuth, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { newId } from '../auth/deviceId';
import { customFieldIssues, customFieldIssuesIn, serverFields, useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CustomFieldInputs, customFieldReasonText, customFieldsBody, customFieldValues, fieldLabel, missingCustomFields, useCustomFieldDefinitions, type CustomFieldIssue } from '../components/CustomFieldInputs';
import { useEntrySettings, useProjectLists } from '../components/entryReads';
import { displayName, isolatedItemName } from '../components/itemName';
import { recentItems } from '../components/recentItems';
import { PrintNote } from '../components/PrintNote';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { earliestAllowedDay, nearBackdateLimit } from '../components/movementBody';
import { IssueFields, NO_TAGS, resolveTags, type TagField, type Tags } from '../components/movement-fields/IssueFields';
import { lineIds, SeveralLine, type SeveralLineValue } from '../components/movement-fields/SeveralLine';
import { SupplierFields } from '../components/movement-fields/SupplierFields';
import { buildSeveral, hasSeveralErrors, refusedLineOf, severalFieldErrors, type LineErrors, type SeveralErrors, type SeveralType } from '../components/severalBody';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorSummary } from '../components/ui/ErrorSummary';
import { Field } from '../components/ui/Field';
import { blurIntoSubmit, useChangedFields, useRecheck } from '../components/ui/formValidation';
import { EnterKeyHint, Input } from '../components/ui/Input';
import { useAnnounce } from '../components/ui/LiveAnnouncer';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Page } from '../components/ui/Page';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { SelectField } from '../components/ui/SelectField';
import { isNetworkFailure, itemFromCache } from '../offline/cache';
import type { OutboxItem, SyncIssue } from '../offline/db';
import { useOffline } from '../offline/OfflineProvider';
import { earlyBalanceCheck, getIssue, IssueGoneError } from '../offline/outbox';
import { readReference } from '../offline/reference';
import { markUsed } from '../pwa/installStore';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { movementTags } from './movementTags';

const COMMAND_TYPE = { [MovementType.RECEIPT]: SyncCommandType.RECEIPT_LINES, [MovementType.ISSUE]: SyncCommandType.ISSUE_LINES } as const;

/** A refused entry of several items, as the form takes it up again (Edit and retry, D-046 B3). */
interface Retry {
  issueId: string;
  code: string;
  /** The line the server refused, by index. */
  refusedLine: number | null;
  /** The custom fields the server refused, with why (D-245). */
  customErrors: CustomFieldIssue[];
  type: SeveralType;
  /** What the lines share, as the payload has it. */
  payload: Record<string, unknown>;
  lines: Omit<SeveralLineValue, 'key'>[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The form's start from a refused command. Each item is the cached one, else the server's, else what the entry itself
 * kept of it: the cache holds active items only, and the refusal may be that this one no longer is.
 */
async function loadRetry(issue: SyncIssue, userId: string, getItem: (id: string) => Promise<ItemSummary>): Promise<Retry> {
  const { command } = issue;
  const payload = (command.payload ?? {}) as Record<string, unknown>;
  if ((command.type !== SyncCommandType.RECEIPT_LINES && command.type !== SyncCommandType.ISSUE_LINES) || !Array.isArray(payload.lines)) {
    throw new Error('not an entry this form records');
  }
  const cached = (await readReference(userId).catch(() => null))?.data.items ?? [];
  const lines = await Promise.all((payload.lines as Record<string, unknown>[]).map(async (line, i) => {
    const id = text(line.itemId);
    const own = cached.find((c) => c.id === id);
    const kept = command.items?.[i];
    const item = own ? itemFromCache(own) : await getItem(id).catch((failure: unknown) => {
      if (!kept) throw failure;
      return { ...kept, id, tracksExpiry: text(line.expiryDate) !== '', active: false };
    });
    return { item, qty: text(line.qty), price: text(line.unitPrice), expiryDate: text(line.expiryDate) };
  }));
  return {
    issueId: issue.id,
    code: issue.code,
    refusedLine: refusedLineOf(issue.code, issue.details),
    customErrors: customFieldIssuesIn(issue.code, issue.details),
    type: command.type === SyncCommandType.ISSUE_LINES ? MovementType.ISSUE : MovementType.RECEIPT,
    payload,
    lines,
  };
}

/**
 * D-240: several items on one receipt or one issue. They share the project, the day, and the paper or the place, and
 * are recorded together or not at all. Everything else is as on Record movement, offline included.
 */
export function MovementSeveral() {
  const { t } = useTranslation(['movements', 'common', 'offline']);
  const api = useApi();
  const { session } = useAuth();
  const navigate = useNavigate();
  const userId = session?.user.id;
  const retryId = useSearchParams()[0].get('retry');
  const settings = useEntrySettings();
  const [retry, setRetry] = useState<Retry | null>(null);
  const [retryError, setRetryError] = useState(false);
  // Ruling F-9: the issue whose "may already be recorded" confirmation the user has accepted.
  const [confirmedId, setConfirmedId] = useState<string | null>(null);

  // Read once per issue and user: a second read would throw away what was edited since.
  useEffect(() => {
    if (!retryId || !userId) return;
    let live = true;
    setRetry(null);
    setRetryError(false);
    void (async () => {
      try {
        const issue = await getIssue(userId, retryId);
        if (!issue) throw new Error('gone');
        const loaded = await loadRetry(issue, userId, api.getItem);
        if (live) setRetry(loaded);
      } catch {
        if (live) setRetryError(true);
      }
    })();
    return () => { live = false; };
  }, [api, retryId, userId]);

  const { projects, loadError } = settings;
  const ready = !retryId || retry?.issueId === retryId;
  const confirming = Boolean(retryId) && ready && retry?.code === ERROR_CODES.SYNC_ID_CONFLICT && confirmedId !== retryId;
  return (
    <AppShell>
      <Page width="form">
        {!retryId && <Link to="/movements/new" className={BACK_LINK}>{t('movements:entry.several.single')}</Link>}
        <PageHeader title={t(retryId ? 'offline:retry.title' : 'movements:entry.several.title')} />
        {retryId && retryError && (
          <div className="space-y-2">
            <Alert>{t('offline:retry.missing')}</Alert>
            <Link to="/sync" className={BACK_LINK}>{t('offline:retry.back')}</Link>
          </div>
        )}
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="secondary" className="min-h-11" onClick={settings.reload}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {confirming && (
          <ConfirmDialog
            title={t('offline:sync.idConflictTitle')}
            body={t('offline:sync.idConflictBody')}
            confirm={t('offline:sync.idConflictConfirm')}
            onCancel={() => void navigate('/sync')}
            onConfirm={() => setConfirmedId(retryId)}
          />
        )}
        {!projects && !loadError && <LoadingStatus shape="form" rows={5} />}
        {session && projects && ready && !retryError && !confirming && (projects.length === 0
          ? <Card><EmptyState title={t('movements:entry.noProjects')} /></Card>
          : <Card><SeveralForm key={retryId ?? undefined} projects={projects} settings={settings} retry={retryId ? retry : null} /></Card>)}
      </Page>
    </AppShell>
  );
}

let nextKey = 1;
const emptyLine = (): SeveralLineValue => ({ key: nextKey++, item: null, qty: '', price: '', expiryDate: '' });
const begun = (line: SeveralLineValue) => line.item !== null || line.qty.trim() !== '' || line.price.trim() !== '';

/** The form's errors, each line's under its key: a line keeps its own while others are removed. */
type Errors = { shared: SeveralErrors['shared']; lines: Record<number, LineErrors> };
const NO_ERRORS: Errors = { shared: {}, lines: {} };

/** The problems shown that a fresh check still finds; nothing is added. */
function stillWrong(shown: Errors, fresh: Errors): Errors {
  const keep = <T extends object>(a: T, b: T | undefined) => Object.fromEntries(Object.entries(a).filter(([k]) => b?.[k as keyof T])) as T;
  return { shared: keep(shown.shared, fresh.shared), lines: Object.fromEntries(Object.entries(shown.lines).map(([key, line]) => [key, keep(line, fresh.lines[Number(key)])])) };
}

/** What the confirmation after an online save lists. */
interface Recorded { type: SeveralType; projectId: string; lines: { item: ItemSummary; qty: string }[]; movementId?: string }

const RECORD_ANOTHER_ID = 'several-record-another';
const ADD_ID = 'several-add';
const SUBMIT_ID = 'several-submit';
const SHARED_IDS = { project: 'movement-project', future: 'movement-date', date: 'movement-date' } as const;
const TAG_FIELDS = ['block', 'floor', 'apartment', 'element', 'supervisor'] as const;

function SeveralForm({ projects, settings, retry }: { projects: Project[]; settings: ReturnType<typeof useEntrySettings>; retry: Retry | null }) {
  const { t, i18n } = useTranslation(['movements', 'common', 'offline']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const navigate = useNavigate();
  const announce = useAnnounce();
  const offlineCtx = useOffline();
  const { session } = useAuth();
  const userId = session?.user.id;
  const role = session?.user.role;
  const { forCode, forError } = useErrorText();
  const timeZone = useCompanyTimeZone();
  const sessionCurrency = useCompanyCurrency();
  const { backdateLimitDays, hiddenIssueFields } = settings;
  // Record movement opens this screen on the type and the project it had.
  const from = useLocation().state as { type?: string; projectId?: string } | null;
  const payload = retry?.payload;
  const retriedAt = text(payload?.occurredAt) || undefined;

  const [type, setType] = useState<SeveralType>(retry?.type ?? (from?.type === MovementType.ISSUE ? MovementType.ISSUE : MovementType.RECEIPT));
  const [projectId, setProjectId] = useState(() => {
    if (payload) return text(payload.projectId);
    return projects.find((p) => p.id === from?.projectId)?.id ?? (projects.length === 1 ? projects[0]!.id : '');
  });
  const [date, setDate] = useState(() => dayInZone(retriedAt ?? new Date(), timeZone));
  const [supplier, setSupplier] = useState(text(payload?.supplier));
  const [docNo, setDocNo] = useState(text(payload?.docNo));
  const [tags, setTags] = useState<Tags>(() => (payload ? (Object.fromEntries(TAG_FIELDS.map((f) => [f, text(payload[f])])) as Tags) : NO_TAGS));
  const [refusedTags, setRefusedTags] = useState<Partial<Record<TagField, true>>>({});
  const [defsRead, setDefsRead] = useState(0);
  const customDefs = useCustomFieldDefinitions(CustomFieldEntity.MOVEMENT, defsRead);
  const [customValues, setCustomValues] = useState<Record<string, string>>(() => customFieldValues(payload?.customFields as Record<string, unknown> | undefined));
  const [customErrors, setCustomErrors] = useState<CustomFieldIssue[]>(() => retry?.customErrors ?? []);
  const [lines, setLines] = useState<SeveralLineValue[]>(() => (retry && retry.lines.length > 0 ? retry.lines.map((line) => ({ ...emptyLine(), ...line })) : [emptyLine()]));
  const [errors, setErrors] = useState<Errors>(NO_ERRORS);
  // What the server (or this phone's early check) said of a line, by its key; gone with the next change of that line.
  const [refused, setRefused] = useState<Record<number, string>>(() => {
    const line = retry && retry.refusedLine !== null ? lines[retry.refusedLine] : undefined;
    return line ? { [line.key]: forCode(retry!.code) } : {};
  });
  const [blocked, setBlocked] = useState<Record<number, string>>({});
  const [refresh, setRefresh] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  // Edit and retry opens with what the server refused, so its summary is there from the start: the field may be off the screen.
  const [summaryShown, setSummaryShown] = useState(() => customErrors.length > 0);
  const [submitCount, setSubmitCount] = useState(0);
  const { markChanged, takeChanged, clear: clearChanged } = useChangedFields<string>();
  const [recorded, setRecorded] = useState<Recorded | null>(null);
  const [queued, setQueued] = useState<{ stale: boolean; backdate: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  // One id per submit (D-046), kept until the form is edited or saved: a POST that did land is never doubled.
  const commandId = useRef<string | null>(null);
  const focusNext = useRef<string | null>(null);

  const issuing = type === MovementType.ISSUE;
  const project = projects.find((p) => p.id === projectId);
  // As on Record movement: hidden to match the service's rule (section 4), and a refused price is not queued again (O3).
  const canEnterPrices = (role !== Role.STOREKEEPER || Boolean(project?.storekeeperCanEnterPrices)) && retry?.code !== ERROR_CODES.PRICE_NOT_ALLOWED;
  const priceLabel = !issuing && canEnterPrices ? t('movements:entry.price', { currency: t(`common:currency.${settings.readCurrency ?? sessionCurrency}`) }) : null;
  const today = dayInZone(new Date(), timeZone);
  const earliest = role !== Role.STORES_MANAGER && backdateLimitDays !== null ? earliestAllowedDay(new Date(), backdateLimitDays, timeZone) : undefined;

  const projectLists = useProjectLists(projectId, issuing && projectId !== '');
  // A new issue starts from this user's last block, floor and element in the project, into blank fields only.
  const restoredFor = useRef<string | null>(null);
  useEffect(() => {
    if (retry || !issuing || !projectLists || !userId || restoredFor.current === projectId) return;
    restoredFor.current = projectId;
    const remembered = movementTags.read(userId, projectId, projectLists);
    setTags((current) => ({ ...current, ...Object.fromEntries((['block', 'floor', 'element'] as const).filter((f) => current[f] === '' && remembered[f]).map((f) => [f, remembered[f]!])) }));
  }, [retry, issuing, projectLists, userId, projectId]);

  // D-047, M22 Task 5: what was typed since the form opened or last saved. As on Record movement, a new entry leaves out
  // the type, the project and the place: they are carried from entry to entry. A retry counts every field.
  const fields = JSON.stringify([
    lines.filter(begun).map((l) => [l.item?.id, l.qty, l.price, l.expiryDate]), date, supplier, docNo, tags.apartment, tags.supervisor,
    Object.entries(customValues).filter(([, v]) => v !== ''), retry ? [projectId, tags.block, tags.floor, tags.element] : null,
  ]);
  const baseline = useRef(fields);
  const saved = recorded !== null || queued !== null;
  useLayoutEffect(() => { if (saved) baseline.current = fields; });
  const { allowLeave, guard } = useUnsavedChanges(!saved && baseline.current !== fields);

  useEffect(() => {
    if (focusNext.current === null) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  }, [lines, recorded]);

  // The form is off while it is saved, and that took the focus from the button: it goes back there, unless the summary or the confirmation has it.
  const wasSaving = useRef(false);
  useEffect(() => {
    if (wasSaving.current && !saving && document.activeElement === document.body) document.getElementById(SUBMIT_ID)?.focus({ preventScroll: true });
    wasSaving.current = saving;
  }, [saving]);

  /**
   * Enter goes on to the next field, and from the last one to Add item: typing down a delivery note must not record it after the
   * first item. Only the button records (it is no submit button, so the browser has nothing to submit by itself).
   */
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    // The item search uses Enter itself while its list is open, and so does an input method for what it composes.
    if (event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing) return;
    const from = event.target as HTMLElement;
    // A key held down goes one step, not through the form and into a button.
    if (event.repeat) event.preventDefault();
    if (event.repeat || !from.matches('input, select')) return;
    event.preventDefault();
    // A search still waiting for its list keeps the focus: going on would leave the words behind and no item chosen.
    if (from.matches('[role="combobox"]') && (from as HTMLInputElement).value.trim() !== '') return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(`input, select, #${ADD_ID}:enabled`)];
    // Add item is off while a line has no item: on to that line's search.
    const open = lines.find((l) => l.item === null);
    (stops[stops.indexOf(from) + 1] ?? (open && document.getElementById(lineIds(open.key).item)))?.focus();
  }

  /** The lines a submit sends: a line left blank is not one, unless it is all there is. */
  const sent = lines.some(begun) ? lines.filter(begun) : lines.slice(0, 1);
  const byKey = (found: SeveralErrors): Errors => ({
    shared: found.shared,
    lines: Object.fromEntries(Object.entries(found.lines).flatMap(([i, line]) => (sent[Number(i)] ? [[sent[Number(i)]!.key, line]] : []))),
  });
  const build = () => buildSeveral(
    {
      type, projectId, date, priceOffered: priceLabel !== null, supplier, docNo,
      // A tag the company hides is not on the form, so only a remembered value could fill it: never sent.
      tags: resolveTags(retry ? tags : { ...tags, ...Object.fromEntries(hiddenIssueFields.map((f) => [f, ''])) }, projectLists),
      customFields: customFieldsBody(customDefs ?? [], customValues, 'create'),
      // B3: a retry keeps the entry's own instant unless its day was changed.
      originalOccurredAt: retriedAt,
    },
    sent.map((l) => ({ itemId: l.item?.id ?? '', qty: l.qty, price: l.price, expiryDate: l.expiryDate, expiryOffered: Boolean(l.item?.tracksExpiry) })),
    new Date(),
    timeZone,
  );
  const check = (): Errors => {
    const built = build();
    return built.ok ? NO_ERRORS : byKey(built.errors);
  };

  // M32 ruling 5: a message goes at the edit that puts it right. A server's refusal of a field waits for the next submit.
  const refusedByServer = useRef(false);
  const recheck = useRecheck<null>(() => {
    if (hasSeveralErrors(errors) && !refusedByServer.current) setErrors((current) => stillWrong(current, check()));
  });
  function edited() {
    commandId.current = null;
    setQueued(null);
    setFormError(null);
    recheck(null);
  }
  const without = (all: Record<number, string>, key: number) => Object.fromEntries(Object.entries(all).filter(([k]) => Number(k) !== key)) as Record<number, string>;
  function patch(key: number, change: Partial<Omit<SeveralLineValue, 'key'>>) {
    if (change.qty !== undefined) markChanged(String(key));
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...change } : l)));
    setRefused((all) => without(all, key));
    setBlocked((all) => without(all, key));
    edited();
  }
  function addLine() {
    const line = emptyLine();
    focusNext.current = lineIds(line.key).item;
    setLines((all) => [...all, line]);
  }
  function removeLine(key: number) {
    const left = lines.filter((l) => l.key !== key);
    const neighbour = left[Math.min(lines.findIndex((l) => l.key === key), left.length - 1)]!;
    focusNext.current = lineIds(neighbour.key)[neighbour.item ? 'qty' : 'item'];
    setLines(left);
    edited();
  }
  function onQtyBlur(key: number, event: FocusEvent<HTMLInputElement>) {
    if (blurIntoSubmit(event) || !takeChanged(String(key))) return;
    const qty = check().lines[key]?.qty;
    setErrors((current) => {
      const { qty: _was, ...rest } = current.lines[key] ?? {};
      return { ...current, lines: { ...current.lines, [key]: { ...rest, ...(qty ? { qty } : {}) } } };
    });
  }

  const nameOf = (item: ItemSummary) => isolatedItemName(item, locale);
  /** A submit that found problems shows the summary and gives it the focus. */
  function failed() {
    setSummaryShown(true);
    setSubmitCount((n) => n + 1);
  }
  /** Lines refused for a reason of their own: said on each, and beside the button for the first, by name. Nothing was recorded. */
  function refuseLines(refusals: { line: SeveralLineValue; reason: string }[]) {
    const [first] = refusals;
    if (!first) return;
    setRefused(Object.fromEntries(refusals.map(({ line, reason }) => [line.key, reason])));
    setFormError(`${t('offline:sync.facts.other', { label: first.line.item ? nameOf(first.line.item) : '', value: first.reason })} ${t('movements:entry.several.none')}`);
    failed();
  }

  function show(failure: unknown) {
    const code = failure instanceof ApiError ? failure.code : null;
    const details = (failure instanceof ApiError ? failure.details : undefined) as { field?: unknown } | undefined;
    const at = code === null ? null : refusedLineOf(code, details);
    const line = at === null ? undefined : sent[at];
    if (line) {
      refuseLines([{ line, reason: code === ERROR_CODES.PLAN_APPROVAL_REQUIRED ? `${forCode(code)} ${t('movements:entry.several.overPlan')}` : forError(failure) }]);
      // The balances that let the attempt look fine are read again.
      if (code === ERROR_CODES.INSUFFICIENT_STOCK) setRefresh((n) => n + 1);
      return;
    }
    if (code === ERROR_CODES.TAG_NOT_IN_PROJECT_LIST && TAG_FIELDS.includes(details?.field as TagField)) {
      setRefusedTags({ [details!.field as TagField]: true });
      failed();
      return;
    }
    const custom = customFieldIssues(failure);
    if (custom.length > 0) {
      setCustomErrors(custom);
      failed();
      // A refused key the form does not show: say so at form level and read the definitions again.
      if (custom.some((i) => !(customDefs ?? []).some((d) => d.key === i.key))) {
        setFormError(forCode(ERROR_CODES.CUSTOM_FIELD_INVALID));
        setDefsRead((n) => n + 1);
      }
      return;
    }
    const found = severalFieldErrors(serverFields(failure));
    if (hasSeveralErrors(found)) {
      refusedByServer.current = true;
      setErrors(byKey(found));
      failed();
    } else setFormError(forError(failure));
  }

  /** D-245, as on Record movement: an entry that waits on this phone is judged only when it syncs, so a required custom field left blank is said now. */
  function missesCustomField(): boolean {
    const missing = missingCustomFields(customDefs ?? [], customValues);
    if (missing.length === 0) return false;
    setCustomErrors(missing);
    failed();
    return true;
  }

  /**
   * Queues the entry under `id` (D-046): one command, so it is sent, and refused, as a whole. Each line of an issue is
   * first held against this phone's figure less what is queued, as a single issue is (B8).
   */
  async function queue(body: ReceiptLinesBody | IssueLinesBody, id: string, mayRefuse: boolean): Promise<boolean> {
    setSaving(true);
    try {
      if (!offlineCtx || !userId) {
        setFormError(forCode(ERROR_CODES.UNAUTHENTICATED));
        return false;
      }
      let stale = false;
      if (issuing) {
        const checks = await Promise.all(body.lines.map((l) => earlyBalanceCheck({ userId, projectId: body.projectId, itemId: l.itemId, qty: l.qty })));
        const short = sent.filter((_line, i) => checks[i]!.status === 'block');
        if (mayRefuse && short.length > 0) {
          setBlocked(Object.fromEntries(short.map((line) => [line.key, checks[sent.indexOf(line)]!.available!])));
          refuseLines(short.map((line) => ({ line, reason: forCode(ERROR_CODES.INSUFFICIENT_STOCK) })));
          return false;
        }
        stale = checks.some((c) => c.status !== 'ok');
      }
      const items: OutboxItem[] = sent.map(({ item }) => ({ code: item!.code, nameEn: item!.nameEn, nameAr: item!.nameAr, unit: item!.unit }));
      await offlineCtx.enqueue({ id, type: COMMAND_TYPE[type], payload: body, items, ...(retry ? { replacesIssueId: retry.issueId } : {}) });
      const backdate = role !== Role.STORES_MANAGER && backdateLimitDays !== null && nearBackdateLimit(body.occurredAt, new Date(), backdateLimitDays, timeZone);
      markUsed();
      setQueued({ stale, backdate });
      return true;
    } catch (failure) {
      setFormError(failure instanceof IssueGoneError ? t('offline:retry.gone') : forError(failure));
      return false;
    } finally {
      setSaving(false);
    }
  }

  /** Recorded (one of its movements), refused (and shown), or in doubt: no answer came, or a proxy's, so the POST may or may not have landed. */
  async function post(body: ReceiptLinesBody | IssueLinesBody, id: string): Promise<{ movementId?: string } | 'refused' | 'doubt'> {
    setSaving(true);
    try {
      const sending = offlineCtx ? { ...body, clientCommandId: id } : body;
      // Ruling F-2: sent only as the user who submitted it.
      const as = userId ? { expectUserId: userId } : undefined;
      const document = await (issuing ? api.createIssueLines(sending as IssueLinesBody, as) : api.createReceiptLines(sending as ReceiptLinesBody, as));
      return { movementId: document?.movements?.[0]?.id };
    } catch (failure) {
      if (offlineCtx && (isNetworkFailure(failure) || isGatewayError(failure))) return 'doubt';
      show(failure);
      return 'refused';
    } finally {
      setSaving(false);
    }
  }

  async function record() {
    refusedByServer.current = false;
    setErrors(NO_ERRORS);
    setRefused({});
    setBlocked({});
    setRefusedTags({});
    setCustomErrors([]);
    setFormError(null);
    setQueued(null);
    setSummaryShown(false);
    clearChanged();

    const built = build();
    if (!built.ok) {
      setErrors(byKey(built.errors));
      failed();
      return;
    }
    const { body } = built;
    commandId.current ??= newId();
    const id = commandId.current;
    if (retry) {
      if (missesCustomField()) return;
      // B3: always queued, under a new id, in the place of the issue; then back to /sync.
      if (!(await queue(body, id, true))) return;
      remember(body.projectId);
      allowLeave();
      void navigate('/sync', { state: { notice: 'requeued' } });
      return;
    }
    // Busy before the outbox read: a second tap must not start a second entry.
    setSaving(true);
    let mustQueue = false;
    try {
      // Offline, or (B3) earlier entries are still queued: a direct POST must not overtake them.
      mustQueue = Boolean(offlineCtx && (!offlineCtx.online || await offlineCtx.hasPending()));
    } finally {
      setSaving(false);
    }
    if (mustQueue) {
      if (missesCustomField()) return;
      if (!(await queue(body, id, true))) return;
    } else {
      const outcome = await post(body, id);
      if (outcome === 'refused') return;
      // The POST may have landed before the connection dropped, so the early check cannot refuse it here.
      if (outcome === 'doubt' && !(await queue(body, id, false))) return;
      if (typeof outcome === 'object') {
        markUsed();
        setRecorded({ type, projectId: body.projectId, movementId: outcome.movementId, lines: sent.map((l, i) => ({ item: l.item!, qty: body.lines[i]!.qty })) });
        focusNext.current = RECORD_ANOTHER_ID;
        announce(t('movements:entry.several.saved', { count: sent.length }));
      }
    }
    remember(body.projectId);
    // The next one is another delivery or another trip: the type, project, day and place stay, the paper and the items go.
    // A line that was not sent stays: an item picked just before the press may arrive only now.
    setLines((all) => {
      const unsent = all.filter((l) => begun(l) && !sent.some((s) => s.key === l.key));
      return unsent.length > 0 ? unsent : [emptyLine()];
    });
    setSupplier('');
    setDocNo('');
    setTags((current) => ({ ...current, apartment: '' }));
    setCustomValues({});
    commandId.current = null;
  }

  /** As Record movement does: the items head this user's recent ones, and an issue's place is kept for the next. */
  function remember(entryProjectId: string) {
    if (!userId) return;
    // The first line ends up first.
    for (const { item } of [...sent].reverse()) {
      if (item) recentItems.push(userId, entryProjectId, { id: item.id, code: item.code, nameEn: item.nameEn, nameAr: item.nameAr, unit: item.unit });
    }
    if (issuing && !retry) movementTags.write(userId, entryProjectId, { block: tags.block, floor: tags.floor, element: tags.element });
  }

  if (recorded) {
    return (
      <section aria-labelledby="several-recorded-title" className="space-y-4">
        <h2 id="several-recorded-title" className="flex items-center gap-3 text-2xl font-semibold tracking-tight text-ink rtl:tracking-normal">
          <CircleCheck aria-hidden className="h-8 w-8 shrink-0 animate-pop text-success-600" />
          {t('movements:entry.several.saved', { count: recorded.lines.length })}
        </h2>
        <div className="space-y-1.5 rounded-control bg-surface p-4 text-md text-ink" data-testid="several-recorded">
          <p>{t('movements:entry.confirm.type', { type: t(`movements:types.${recorded.type}`) })}</p>
          <ul>
            {recorded.lines.map(({ item, qty }) => (
              <li key={item.id} className="flex items-center justify-between gap-3">
                <Link to={`/items/${item.id}/card?projectId=${recorded.projectId}`} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 text-brand-700 underline">
                  <bdi>{item.code}</bdi> <bdi className="truncate">{displayName(item, locale)}</bdi>
                </Link>
                <span className="shrink-0 font-semibold">{formatQtyUnit(qty, item.unit, locale)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Button
          id={RECORD_ANOTHER_ID}
          className="min-h-11"
          onClick={() => { setRecorded(null); focusNext.current = lineIds(lines[0]!.key)[lines[0]!.item ? 'qty' : 'item']; }}
        >
          {t('movements:entry.confirm.recordAnother')}
        </Button>
        {/* Any of its lines names the whole entry (D-244). */}
        {recorded.movementId && <PrintNote of="movements" id={recorded.movementId} />}
      </section>
    );
  }

  // Said at once, whoever put the item there: the second line of it, never the first.
  const firstWith = new Map<string, number>();
  for (const line of lines) if (line.item && !firstWith.has(line.item.id)) firstWith.set(line.item.id, line.key);
  const messageOf = (line: SeveralLineValue) =>
    line.item && firstWith.get(line.item.id) !== line.key ? t('movements:entry.several.duplicate') : refused[line.key];

  const sharedError = (key: keyof typeof SHARED_IDS) => (errors.shared[key] ? t(`movements:entry.errors.${key}`) : undefined);
  const entryOf = (key: keyof typeof SHARED_IDS) => { const message = sharedError(key); return message ? [{ fieldId: SHARED_IDS[key], message }] : []; };
  const labelled = (label: string, message: string) => `${t('common:table.cellLabel', { label })} ${message}`;
  // In the page's order; a line's problems lead with its item, or its number while it has none.
  const summary = summaryShown
    ? [
        ...entryOf('project'),
        ...TAG_FIELDS.flatMap((f) => (refusedTags[f] ? [{ fieldId: `movement-${f}`, message: labelled(t(`movements:entry.tags.${f}`), forCode(ERROR_CODES.TAG_NOT_IN_PROJECT_LIST)) }] : [])),
        ...(customDefs ?? []).flatMap((def) => {
          const issue = customErrors.find((e) => e.key === def.key);
          return issue ? [{ fieldId: `custom-${def.key}`, message: labelled(fieldLabel(def, locale), customFieldReasonText(i18n, issue.reason)) }] : [];
        }),
        ...(errors.shared.future ? entryOf('future') : entryOf('date')),
        ...lines.flatMap((line, i) => {
          const name = line.item ? nameOf(line.item) : t('movements:entry.several.line', { n: i + 1 });
          const ids = lineIds(line.key);
          const entry = (fieldId: string, reason: string) => ({ fieldId, message: t('offline:sync.facts.other', { label: name, value: reason }) });
          const message = messageOf(line);
          return [
            ...(message ? [entry(ids.qty, message)] : []),
            ...(['item', 'qty', 'price', 'expiry'] as const).flatMap((key) => (errors.lines[line.key]?.[key] ? [entry(ids[key], t(`movements:entry.errors.${key}`))] : [])),
          ];
        }),
      ]
    : [];
  const full = lines.length >= MOVEMENT_LINES_MAX;

  return (
    <EnterKeyHint.Provider value="next">
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the form only hears Enter from the fields inside it */}
      <form onSubmit={(event) => event.preventDefault()} onKeyDown={onKeyDown} noValidate className="entry-form space-y-5">
        <ErrorSummary id="several-form-errors" errors={summary} focusKey={submitCount} />
        {queued && (
          <div role="status" className="space-y-1 animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
            <p>{t('offline:queued.saved')}</p>
            {queued.stale && <p className="font-semibold text-warning-700">{t('offline:queued.staleBalance')}</p>}
            {queued.backdate && <p className="font-semibold text-warning-700">{t('offline:queued.backdate')}</p>}
          </div>
        )}
        {/* Nothing changes while it is saved: what was typed meanwhile would be neither in the entry nor on the form after it. */}
        <fieldset disabled={saving} className="min-w-0 space-y-5">
          <SegmentedControl
            name="several-type"
            label={t('movements:entry.type')}
            value={type}
            options={(retry ? [type] : [MovementType.ISSUE, MovementType.RECEIPT]).map((value) => ({ value, label: t(`movements:types.${value}`) }))}
            onChange={(value) => {
              if (value === type) return;
              setType(value as SeveralType);
              setSupplier('');
              setDocNo('');
              setRefused({});
              setBlocked({});
              setRefusedTags({});
              setSummaryShown(false);
              edited();
            }}
          />
          <SelectField
            id="movement-project"
            label={t('movements:entry.project')}
            className="min-h-11"
            value={projectId}
            required
            error={sharedError('project')}
            onChange={(event) => { setProjectId(event.target.value); setTags(NO_TAGS); setRefusedTags({}); setRefused({}); setBlocked({}); edited(); }}
          >
            <option value="">{t('movements:entry.projectPlaceholder')}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
          {issuing && projectLists && (
            <IssueFields
              lists={projectLists}
              tags={tags}
              onChange={(field, value) => { setTags((current) => ({ ...current, [field]: value })); setRefusedTags({}); edited(); }}
              refused={refusedTags}
              hiddenIssueFields={hiddenIssueFields}
            />
          )}
          {!issuing && (
            <SupplierFields
              projectId={projectId}
              supplier={supplier}
              docNo={docNo}
              onSupplier={(value) => { setSupplier(value); edited(); }}
              onDocNo={(value) => { setDocNo(value); edited(); }}
            />
          )}
          <CustomFieldInputs
            entity={CustomFieldEntity.MOVEMENT}
            definitions={customDefs}
            values={customValues}
            onChange={(values) => { setCustomValues(values); setCustomErrors([]); edited(); }}
            errors={customErrors}
          />
          <Field
            id="movement-date"
            label={t('movements:entry.date')}
            required
            hint={date !== '' && date < today ? t('movements:entry.backdated') : undefined}
            error={sharedError('future') ?? sharedError('date')}
          >
            <Input ltr type="date" className="min-h-11" value={date} min={earliest} max={today} onChange={(event) => { setDate(event.target.value); edited(); }} />
          </Field>

          <fieldset className="space-y-4">
            <legend className="text-sm font-semibold text-ink">{t('movements:entry.several.lines')}</legend>
            {lines.map((line, i) => (
              <SeveralLine
                key={line.key}
                n={i + 1}
                line={line}
                projectId={projectId}
                leavesStock={issuing}
                priceLabel={priceLabel}
                priceHint={i === 0 ? t('movements:entry.priceHint') : undefined}
                errors={errors.lines[line.key]}
                message={messageOf(line)}
                blocked={blocked[line.key]}
                refresh={refresh}
                canRemove={lines.length > 1}
                onChange={(change) => patch(line.key, change)}
                onQtyBlur={(event) => onQtyBlur(line.key, event)}
                onRemove={() => removeLine(line.key)}
              />
            ))}
            {full && <p className="text-sm text-ink-muted">{t('movements:entry.several.full', { max: MOVEMENT_LINES_MAX })}</p>}
            {/* One empty line at a time: its picker is the only search box on the page. */}
            <Button id={ADD_ID} variant="secondary" className="min-h-11" disabled={full || lines.some((l) => l.item === null)} onClick={addLine}>
              {t('movements:entry.several.add')}
            </Button>
          </fieldset>
        </fieldset>

        <div className="entry-submit-bar sticky z-10 -mx-4 space-y-2 bg-card/95 px-4 pt-3 sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:pt-0">
          {formError && <Alert>{formError}</Alert>}
          <ReadOnlyReason />
          <Button id={SUBMIT_ID} data-submit writes loading={saving} onClick={() => void record()} className="!min-h-14 w-full !text-lg">
            {t(retry ? 'offline:retry.submit' : 'movements:entry.several.submit')}
          </Button>
        </div>
      </form>
      {guard}
    </EnterKeyHint.Provider>
  );
}
