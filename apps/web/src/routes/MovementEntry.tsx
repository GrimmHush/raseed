import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck } from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CustomFieldEntity, dayInZone, ENTRY_MOVEMENT_TYPES, ERROR_CODES, formatQty, formatQtyUnit, MovementType, ownField, type CurrencyValue, type HideableIssueField, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { ApiError, isGatewayError } from '../api/client';
import {
  useApi,
  type AdjustmentBody,
  type EntryBody,
  type IssueBody,
  type ItemSummary,
  type OpeningBalanceBody,
  type OverPlanLine,
  type Project,
  type ProjectLists,
  type ReceiptBody,
  type ReturnFromSiteBody,
  type ReturnToSupplierBody,
} from '../api/queries';
import { useAuth, useCompanyCurrency, useCompanyTimeZone } from '../auth/AuthProvider';
import { newId } from '../auth/deviceId';
import { customFieldIssues, customFieldIssuesIn, serverFields, useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CustomFieldInputs, customFieldReasonText, customFieldsBody, customFieldValues, fieldLabel, missingCustomFields, useCustomFieldDefinitions, type CustomFieldIssue } from '../components/CustomFieldInputs';
import { isolateName } from '../components/isolateName';
import { ItemPicker } from '../components/ItemPicker';
import { recentItems } from '../components/recentItems';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { AdjustmentFields } from '../components/movement-fields/AdjustmentFields';
import { IssueFields, NO_TAGS, resolveTags, type TagField, type Tags } from '../components/movement-fields/IssueFields';
import { QtyInput } from '../components/movement-fields/QtyInput';
import { ReturnFields } from '../components/movement-fields/ReturnFields';
import { SupplierFields } from '../components/movement-fields/SupplierFields';
import { ReturnSourcePicker } from '../components/ReturnSourcePicker';
import { westernDigits } from '../components/westernDigits';
import {
  buildEntry,
  exceedsAvailable,
  stockLeft,
  earliestAllowedDay,
  isValidReason,
  movementFieldErrors,
  nearBackdateLimit,
  type EntryErrors,
  type EntryField,
  type EntryType,
  type MovementPrefill,
} from '../components/movementBody';
import { Alert } from '../components/ui/Alert';
import { Button, buttonClass } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { BACK_LINK, PageHeader } from '../components/ui/PageHeader';
import { ErrorSummary } from '../components/ui/ErrorSummary';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { blurIntoSubmit, useChangedFields, useRecheck } from '../components/ui/formValidation';
import { useAnnounce } from '../components/ui/LiveAnnouncer';
import { SegmentedControl } from '../components/ui/SegmentedControl';
import { SelectField } from '../components/ui/SelectField';
import { isNetworkFailure, itemFromCache, projectFromCache, useCacheRead } from '../offline/cache';
import { useOffline } from '../offline/OfflineProvider';
import { useUnsavedChanges } from '../pwa/unsavedChanges';
import { earlyBalanceCheck, getIssue, IssueGoneError } from '../offline/outbox';
import { markUsed } from '../pwa/installStore';
import { movementTags } from './movementTags';
import { displayName } from '../components/itemName';
import { Page } from '../components/ui/Page';
import { LoadingStatus } from '../components/ui/LoadingStatus';

/** `create` records a new movement; `correct` voids one and enters its replacement; `request` asks a manager to do either. */
export type EntryMode = 'create' | 'correct' | 'request';

/**
 * Edit and retry of a sync issue (D-046, B3): create mode opened as `/movements/new?retry=<issueId>`, prefilled from the
 * refused command's payload. What a movement row does not carry (return reason and note, source, adjustment reason) is
 * in the payload, so it is prefilled too.
 */
export interface RetryPrefill extends MovementPrefill {
  returnReason?: string;
  returnNote?: string;
  sourceMovementId?: string;
  reason?: string;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The form's prefill from a refused command's payload (the very body the online POST takes). */
export function prefillFromCommand(issueId: string, type: string, payload: unknown): RetryPrefill {
  const p = (payload ?? {}) as Record<string, unknown>;
  const custom = p.customFields && typeof p.customFields === 'object' ? (p.customFields as Record<string, string | null>) : null;
  return {
    id: issueId,
    type,
    projectId: text(p.projectId) ?? '',
    itemId: text(p.itemId) ?? '',
    qty: text(p.qty) ?? '',
    unitPrice: text(p.unitPrice) ?? null,
    unitCost: text(p.unitCost) ?? null,
    direction: p.direction === 'OUT' ? 'OUT' : 'IN',
    occurredAt: text(p.occurredAt) ?? new Date().toISOString(),
    expiryDate: text(p.expiryDate) ?? null,
    supplier: text(p.supplier) ?? null,
    docNo: text(p.docNo) ?? null,
    block: text(p.block) ?? null,
    floor: text(p.floor) ?? null,
    apartment: text(p.apartment) ?? null,
    element: text(p.element) ?? null,
    supervisor: text(p.supervisor) ?? null,
    customFields: custom,
    returnReason: text(p.returnReason),
    returnNote: text(p.returnNote),
    sourceMovementId: text(p.sourceMovementId),
    reason: text(p.reason),
  };
}

const ENTRY_TYPES = new Set<string>(ENTRY_MOVEMENT_TYPES);

/**
 * Receipt, issue, returns and (for a stores manager) adjustments and opening balances on one screen, plus the
 * correct and request-edit modes of the same form. Built for a phone on a building site: one column, decimal keypads,
 * and 44px targets. The balance fetched here is a cache that warns early; the server's check is the one that
 * refuses, and both reach the user.
 *
 * The correct and request modes prefill from the movement passed as router state (`MovementPrefill`): the API has no
 * single-movement read. Opened without it, they say so rather than showing a blank form.
 *
 * Offline (D-046): in offline mode, or when a read fails with NETWORK, projects, settings, lists, custom fields and the
 * balance come from the reference cache, and a new entry is queued in the outbox rather than posted (see `onSubmit`).
 */
export function MovementEntry({ mode = 'create' }: { mode?: EntryMode }) {
  const { t } = useTranslation(['movements', 'common', 'offline']);
  const api = useApi();
  const { forError } = useErrorText();
  const { session } = useAuth();
  const { read } = useCacheRead();
  const given = (useLocation().state as { movement?: MovementPrefill } | null)?.movement;
  const retryId = useSearchParams()[0].get('retry');
  const retrying = mode === 'create' && Boolean(retryId);
  const navigate = useNavigate();
  const [retry, setRetry] = useState<{ issueId: string; prefill: RetryPrefill; idConflict: boolean; priceRefused: boolean; customErrors: CustomFieldIssue[] } | null>(null);
  // Ruling F-9: the issue whose "may already be recorded" confirmation the user has accepted.
  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState(false);
  // A movement of a type this form cannot record (a void, a transfer leg) is as unusable as none at all.
  const movement = given && ENTRY_TYPES.has(given.type) ? given : undefined;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [backdateLimitDays, setBackdateLimitDays] = useState<number | null>(null);
  const [hiddenIssueFields, setHiddenIssueFields] = useState<HideableIssueField[]>([]);
  const [readCurrency, setReadCurrency] = useState<CurrencyValue | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prefillItem, setPrefillItem] = useState<ItemSummary | null>(null);
  const [prefillError, setPrefillError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // The limit only bounds the date input. Failing to read it must not stop a movement being entered:
    // the server enforces the limit either way.
    // The same read carries the currency label beside prices; unread (an older server or cache has none), the session's applies.
    read(async () => (await api.me()).company, (r) => r.data.company)
      .then((company) => { if (live) { setBackdateLimitDays(company.backdateLimitDays); setReadCurrency(company.currency ?? null); } })
      .catch(() => undefined);
    // Which issue fields the company hides (D-036); every role may read it. Unread, nothing is hidden: presentation only.
    read(async () => (await api.getCompany()).hiddenIssueFields ?? [], (r) => r.data.company.hiddenIssueFields as HideableIssueField[])
      .then((hidden) => { if (live) setHiddenIssueFields(hidden); })
      .catch(() => undefined);
    void (async () => {
      try {
        const list = await read(async () => (await api.listProjects()).projects, (r) => r.data.projects.map(projectFromCache));
        if (!live) return;
        // An archived project refuses writes, so it is not offered; the server refuses it regardless.
        setProjects(list.filter((p) => p.status === ProjectStatus.ACTIVE));
        setLoadError(null);
      } catch (failure) {
        if (live) setLoadError(forError(failure));
      }
    })();
    return () => { live = false; };
  }, [api, forError, attempt, read]);

  // The prefill names its item by id only; the picker needs the item itself.
  const prefillItemId = mode === 'create' ? undefined : movement?.itemId;
  useEffect(() => {
    if (!prefillItemId) return;
    let live = true;
    api.getItem(prefillItemId).then(
      (found) => { if (live) setPrefillItem(found); },
      (failure) => { if (live) setPrefillError(forError(failure)); },
    );
    return () => { live = false; };
  }, [api, forError, prefillItemId]);

  // Edit and retry: the issue is read from this phone, and its item through the cache when offline (the route is offlineOk).
  // Loaded once per issue and user (fix round 1): `read` changes identity on every online/offline flip, and a re-run would
  // remount the form from the original payload and throw the user's edits away. So `read` is held in a ref, a loaded
  // issue is never loaded again, and `retry` is never cleared by a re-run.
  const userId = session?.user.id;
  const readRef = useRef(read);
  readRef.current = read;
  const loadedRetry = useRef<string | null>(null);
  useEffect(() => {
    if (!retrying || !retryId || !userId) return;
    const key = `${userId}:${retryId}`;
    if (loadedRetry.current === key) return;
    // A different issue or user (round 2): the previous issue's form must not stay mounted, or a failed load here would
    // let a submit replace the previous issue. A same-key re-run never gets this far.
    loadedRetry.current = null;
    setRetry(null);
    setPrefillItem(null);
    setRetryError(false);
    let live = true;
    void (async () => {
      try {
        const issue = await getIssue(userId, retryId);
        if (!issue || !ENTRY_TYPES.has(issue.command.type)) throw new Error('not an entry this form records');
        const prefill = prefillFromCommand(issue.id, issue.command.type, issue.command.payload);
        const found = await readRef.current(() => api.getItem(prefill.itemId), (r) => {
          const cached = r.data.items.find((i) => i.id === prefill.itemId);
          return cached ? itemFromCache(cached) : null;
        });
        if (!live) return;
        loadedRetry.current = key;
        setPrefillItem(found);
        setRetry({
          issueId: issue.id,
          prefill,
          idConflict: issue.code === ERROR_CODES.SYNC_ID_CONFLICT,
          priceRefused: issue.code === ERROR_CODES.PRICE_NOT_ALLOWED,
          customErrors: customFieldIssuesIn(issue.code, issue.details),
        });
      } catch {
        if (live) setRetryError(true);
      }
    })();
    return () => { live = false; };
  }, [api, retrying, retryId, userId]);

  // Never the form of another issue than the one in the URL, and never while its load failed.
  const ready = retrying
    ? Boolean(retry && retry.issueId === retryId && prefillItem && !retryError)
    : mode === 'create' || Boolean(movement && prefillItem);

  // Ruling F-9: an id the server already holds may be this very entry, recorded; the form opens only after the user confirms.
  const confirming = retrying && ready && Boolean(retry?.idConflict) && confirmedId !== retryId;
  const title = mode === 'correct' ? 'movements:entry.mode.correctTitle' : mode === 'request' ? 'movements:entry.mode.requestTitle' : retrying ? 'offline:retry.title' : 'movements:entry.title';
  return (
    <AppShell>
      <Page width="form">
        <PageHeader title={t(title)} />
        {mode !== 'create' && !movement && <Alert>{t('movements:entry.mode.prefillMissing')}</Alert>}
        {prefillError && <Alert>{prefillError}</Alert>}
        {retrying && retryError && (
          <div className="space-y-2">
            <Alert>{t('offline:retry.missing')}</Alert>
            <Link to="/sync" className={BACK_LINK}>{t('offline:retry.back')}</Link>
          </div>
        )}
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="secondary" className="min-h-11" onClick={() => { setLoadError(null); setAttempt((n) => n + 1); }}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {confirming && retry && (
          <ConfirmDialog
            id={`retry-${retry.issueId}`}
            title={t('offline:sync.idConflictTitle')}
            body={t('offline:sync.idConflictBody')}
            confirm={t('offline:sync.idConflictConfirm')}
            onCancel={() => void navigate('/sync')}
            onConfirm={() => setConfirmedId(retry.issueId)}
          />
        )}
        {!projects && !loadError && <LoadingStatus shape="form" rows={5} />}
        {session && projects && ready && !confirming && (projects.length === 0
          ? <Card><EmptyState title={t('movements:entry.noProjects')} /></Card>
          : <Card><EntryForm key={retrying ? retry?.issueId : undefined} projects={projects} backdateLimitDays={backdateLimitDays} readCurrency={readCurrency} hiddenIssueFields={hiddenIssueFields} mode={mode} movement={movement} initialItem={prefillItem} retry={retrying ? retry : null} /></Card>)}
      </Page>
    </AppShell>
  );
}

/** The cached balance and which item and project it was read for, so a stale answer is never shown for another pair. */
interface Cached { key: string; qty: string }

/** What the confirmation after an online save names. */
interface Confirmation {
  type: EntryType;
  item: { id: string; code: string; name: string; unit: string };
  projectId: string;
  qty: string;
  /** The ledger's balance read again after the save; undefined while it is read, null when the read failed. */
  balance?: string | null;
}

/** The confirmation's first action, which takes the focus after a save. */
const RECORD_ANOTHER_ID = 'movement-record-another';

/** The control each entry error is shown against. */
const FIELD_IDS: Record<EntryField, string> = {
  project: 'movement-project',
  item: 'movement-item',
  qty: 'movement-qty',
  returnReason: 'movement-return-reason',
  returnNote: 'movement-return-note',
  direction: 'movement-direction',
  reason: 'movement-adjustment-reason',
  price: 'movement-price',
  expiry: 'movement-expiry',
  future: 'movement-date',
  date: 'movement-date',
  changeReason: 'movement-change-reason',
};

interface EntryFormProps {
  projects: Project[];
  backdateLimitDays: number | null;
  /** The currency read online or from the cached reference; the session's is used until it arrives. */
  readCurrency: CurrencyValue | null;
  hiddenIssueFields: readonly HideableIssueField[];
  mode: EntryMode;
  movement: MovementPrefill | undefined;
  initialItem: ItemSummary | null;
  /** Edit and retry (create mode): the sync issue a submit replaces, and the prefill from its command. */
  retry?: { issueId: string; prefill: RetryPrefill; priceRefused?: boolean; customErrors?: CustomFieldIssue[] } | null;
}

/** Whether any field differs from the baseline, apart from `ignored`; custom values compare key by key, blank for absent. */
function differsFrom<T extends Record<string, unknown>>(base: T, now: T, ignored: (keyof T)[]): boolean {
  return (Object.keys(now) as (keyof T)[]).some((key) => {
    if (ignored.includes(key)) return false;
    const [a, b] = [base[key], now[key]];
    if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
      const x = a as Record<string, string>;
      const y = b as Record<string, string>;
      return [...new Set([...Object.keys(x), ...Object.keys(y)])].some((k) => (ownField(x, k) ?? '') !== (ownField(y, k) ?? ''));
    }
    return a !== b;
  });
}

function EntryForm({ projects, backdateLimitDays, readCurrency, hiddenIssueFields, mode, movement, initialItem, retry }: EntryFormProps) {
  const { t, i18n } = useTranslation(['movements', 'common', 'offline', 'errors']);
  const { session } = useAuth();
  const api = useApi();
  const offlineCtx = useOffline();
  const { read, offline } = useCacheRead();
  const userId = session?.user.id;
  const navigate = useNavigate();
  const { forCode, forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const role = session?.user.role;
  const prefill: RetryPrefill | undefined = mode === 'create' ? retry?.prefill : movement;

  const [type, setType] = useState<EntryType>(prefill && ENTRY_TYPES.has(prefill.type) ? (prefill.type as EntryType) : MovementType.RECEIPT);
  const [projectId, setProjectId] = useState(prefill?.projectId ?? (projects.length === 1 ? projects[0]!.id : ''));
  const [item, setItem] = useState<ItemSummary | null>(initialItem);
  const [qty, setQty] = useState(prefill?.qty ?? '');
  const timeZone = useCompanyTimeZone();
  const sessionCurrency = useCompanyCurrency();
  const currency = t(`common:currency.${readCurrency ?? sessionCurrency}`);
  const [date, setDate] = useState(() => dayInZone(prefill ? prefill.occurredAt : new Date(), timeZone));
  const [expiryDate, setExpiryDate] = useState(prefill?.expiryDate ?? '');
  const [price, setPrice] = useState(prefill?.unitPrice ?? prefill?.unitCost ?? '');
  const [supplier, setSupplier] = useState(prefill?.supplier ?? '');
  const [docNo, setDocNo] = useState(prefill?.docNo ?? '');
  // What a movement row does not carry (why it was returned, why it was adjusted) is asked for again.
  const [returnReason, setReturnReason] = useState(prefill?.returnReason ?? '');
  const [returnNote, setReturnNote] = useState(prefill?.returnNote ?? '');
  const [sourceId, setSourceId] = useState(prefill?.sourceMovementId ?? '');
  const [direction, setDirection] = useState<'' | 'IN' | 'OUT'>(prefill?.direction ?? '');
  const [adjustReason, setAdjustReason] = useState(prefill?.reason ?? '');
  const [changeReason, setChangeReason] = useState('');
  const [kind, setKind] = useState<'CORRECT' | 'VOID'>('CORRECT');
  const [tags, setTags] = useState<Tags>({
    block: prefill?.block ?? '',
    floor: prefill?.floor ?? '',
    apartment: prefill?.apartment ?? '',
    element: prefill?.element ?? '',
    supervisor: prefill?.supervisor ?? '',
  });
  // Custom fields (D-035) of a receipt or an issue; a correction starts from the corrected movement's values.
  const [defsRead, setDefsRead] = useState(0);
  const customDefs = useCustomFieldDefinitions(CustomFieldEntity.MOVEMENT, defsRead);
  const [customValues, setCustomValues] = useState<Record<string, string>>(() => customFieldValues(prefill?.customFields));
  const [customErrors, setCustomErrors] = useState<CustomFieldIssue[]>(() => retry?.customErrors ?? []);
  // The server refused these tags as not in the project's list (a list that changed since it was read).
  const [refusedTags, setRefusedTags] = useState<Partial<Record<TagField, true>>>({});
  // The lists read for one project: a different project's lists are never shown for this one.
  const [listed, setListed] = useState<{ projectId: string; lists: ProjectLists } | null>(null);
  const [errors, setErrors] = useState<EntryErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  // The entry just recorded online, shown in place of the form until "Record another". A snapshot taken at the save:
  // the form's own item and quantity are cleared for the next entry, and nothing flows back from here into them.
  // `balance` is undefined while the re-read is in flight and null when it failed (the entry is recorded either way).
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const confirmRun = useRef(0);
  // Leaving the screen (Open item card, a nav link, sign-out) retires a balance re-read still in flight: the live region
  // sits above the routes, so a late answer would otherwise be announced on the next screen, or to the next user.
  useEffect(() => () => { confirmRun.current += 1; }, []);
  const announce = useAnnounce();
  // Where the focus goes after the next render: the confirmation's first action, or the item picker.
  const focusNext = useRef<'confirmation' | 'picker' | null>(null);
  // M23 Task 13: a failed submit shows the error summary and hands it the focus (`submitCount` is its focus key). A blur
  // before any submit has failed never shows it, so nothing appears above the form to shift it under a tap.
  // Edit and retry opens with what the server refused, so its summary is there from the start: the field may be off the screen.
  const [summaryShown, setSummaryShown] = useState(() => customErrors.length > 0);
  const [submitCount, setSubmitCount] = useState(0);
  // M22 Task 3: the quantity is checked on blur only after it was edited since its last check.
  const { markChanged, takeChanged, clear: clearChanged } = useChangedFields<'qty'>();
  // The project whose remembered block, floor and element were last restored into the form.
  const restoredFor = useRef<string | null>(null);
  // D-046: the last entry went to the outbox; `stale` and `backdate` are the warnings it was queued with (B8, B6).
  const [queued, setQueued] = useState<{ stale: boolean; backdate: boolean } | null>(null);
  // D-046 early check: the queued over-issue was refused against this available figure.
  const [blocked, setBlocked] = useState<string | null>(null);
  // Ruling T5-f: a correction or edit request was refused here because this user's outbox is not empty.
  const [syncFirst, setSyncFirst] = useState(false);
  /**
   * The client command id of the entry on the form (D-046). Kept until the form is edited or the entry is saved or
   * queued, so a resubmit after a failed enqueue reuses the id a NETWORK-failed POST may already have landed under.
   */
  const commandId = useRef<string | null>(null);
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cached, setCached] = useState<Cached | null>(null);
  const latest = useRef(0);
  // D-026: the server held this issue for approval. Keeps the exact body it refused so the request carries it unchanged.
  const [overPlan, setOverPlan] = useState<{ lines: OverPlanLine[]; body: IssueBody } | null>(null);
  const [approvalReason, setApprovalReason] = useState('');
  const [approvalReasonError, setApprovalReasonError] = useState(false);
  const attempted = useRef<IssueBody | null>(null);
  // D-047 and M22 Task 5: the update banner and the leave guard ask while the form holds input not yet saved: any
  // field that differs from how the form opened, or from how the last save left it, or a typed reason for a change.
  // A correction, an edit request and an Edit and retry open prefilled, so every field counts there: retry exists to
  // fix a refused date or project. A new entry leaves out the type, the project and the block, floor and element:
  // they are choices carried from entry to entry and restored from this user's last issue, not typed input.
  const fields = {
    type, projectId, itemId: item?.id ?? '', qty, date, expiryDate, price, supplier, docNo, returnReason, returnNote, sourceId, direction,
    adjustReason, kind, apartment: tags.apartment, supervisor: tags.supervisor, customValues,
    ...(prefill ? { block: tags.block, floor: tags.floor, element: tags.element } : {}),
  };
  const baseline = useRef<typeof fields | null>(null);
  baseline.current ??= fields;
  const saved = Boolean(confirmation || done || queued);
  // While a save is shown, the form as the save left it is the new baseline (layout effect: before the next edit).
  useLayoutEffect(() => {
    if (saved) baseline.current = fields;
  });
  const unsaved = !saved && (changeReason !== '' || differsFrom(baseline.current, fields, prefill ? [] : ['type', 'projectId']));
  const { allowLeave, guard } = useUnsavedChanges(unsaved);

  const project = projects.find((p) => p.id === projectId);
  // The service enforces this per project (section 4); the field is hidden to match, not to protect.
  // O3 (D-106): an issue the server refused PRICE_NOT_ALLOWED is retried without its price whatever the project setting
  // reads here. Offline that setting comes from the cached snapshot, which can still say "allowed", and re-queuing the
  // price would only be refused again at sync.
  const canEnterPrices = (role !== Role.STOREKEEPER || Boolean(project?.storekeeperCanEnterPrices)) && !retry?.priceRefused;
  // A stores manager may back-date past the limit, so their input is not bounded; everyone else's is, up front.
  // A correction keeps the original's date, so it is not bounded here either: the server decides.
  const earliest = mode === 'create' && role !== Role.STORES_MANAGER && backdateLimitDays !== null ? earliestAllowedDay(new Date(), backdateLimitDays, timeZone) : undefined;
  const priceOffered =
    type === MovementType.OPENING_BALANCE ||
    (type === MovementType.RECEIPT && canEnterPrices) ||
    (type === MovementType.ADJUSTMENT && direction === 'IN');
  // Only a receipt of an item that tracks expiry asks for one; the field is optional.
  const expiryOffered = type === MovementType.RECEIPT && Boolean(item?.tracksExpiry);
  const supplierOffered = type === MovementType.RECEIPT || type === MovementType.RETURN_TO_SUPPLIER;
  // A request to void replaces nothing, so it needs no replacement fields.
  const editing = mode !== 'request' || kind === 'CORRECT';
  const leavesStock =
    type === MovementType.ISSUE || type === MovementType.RETURN_TO_SUPPLIER || (type === MovementType.ADJUSTMENT && direction === 'OUT');

  // Only an issue carries tags, so only an issue reads the lists. A failed read leaves the tags free text: the
  // server's check (TAG_NOT_IN_PROJECT_LIST) is the one that constrains them, and it still runs.
  const wantsLists = type === MovementType.ISSUE && editing && projectId !== '';
  useEffect(() => {
    if (!wantsLists) return;
    let live = true;
    read(() => api.getProjectLists(projectId), (r) => r.data.projectLists[projectId]).then(
      (lists) => { if (live) setListed({ projectId, lists }); },
      () => { if (live) setListed({ projectId, lists: { BLOCK: [], FLOOR: [], ELEMENT: [] } }); },
    );
    return () => { live = false; };
  }, [api, wantsLists, projectId, read]);
  const projectLists = listed?.projectId === projectId ? listed.lists : null;

  // A new issue starts from this user's last block, floor and element in the project, once its lists are read (a tag
  // the list no longer holds is dropped). Only into a blank field: what the user typed or a prefill carries is kept. A
  // field the company hides is not rendered, and the submit leaves it out, so a remembered value never goes unseen.
  const restoring = mode === 'create' && !prefill && wantsLists && projectLists !== null && Boolean(userId);
  useEffect(() => {
    if (!restoring || !userId || restoredFor.current === projectId) return;
    restoredFor.current = projectId;
    const remembered = movementTags.read(userId, projectId, projectLists);
    setTags((current) => {
      const next = { ...current };
      for (const field of ['block', 'floor', 'element'] as const) {
        if (next[field] === '' && remembered[field]) next[field] = remembered[field]!;
      }
      return next;
    });
  }, [restoring, userId, projectId, projectLists]);
  // Only receipts and issues carry custom fields (the other entry types have no such column).
  const hasCustomFields = type === MovementType.RECEIPT || type === MovementType.ISSUE;

  const itemId = item?.id;
  const loadBalance = useCallback(async () => {
    const run = ++latest.current;
    if (!itemId || !projectId) {
      setCached(null);
      return;
    }
    // Offline, the figure is the cached balance less what this user has queued out, plus what they queued in (D-046).
    const fromCache = async () => {
      if (!userId) return null;
      const check = await earlyBalanceCheck({ userId, projectId, itemId, qty: '0' });
      return check.available;
    };
    try {
      const qty = offline ? await fromCache() : (await api.stockBalance(itemId, projectId)).qty;
      if (run === latest.current) setCached(qty === null ? null : { key: `${itemId}:${projectId}`, qty });
    } catch (failure) {
      // No cache means no early warning. The server still decides, so this is not worth interrupting entry for.
      const qty = isNetworkFailure(failure) ? await fromCache().catch(() => null) : null;
      if (run === latest.current) setCached(qty === null ? null : { key: `${itemId}:${projectId}`, qty });
    }
  }, [api, itemId, projectId, offline, userId]);
  useEffect(() => { void loadBalance(); }, [loadBalance]);

  const available = item && cached?.key === `${item.id}:${projectId}` ? cached.qty : null;
  // In a correction the original still counts towards the balance, so the cache would warn wrongly there.
  const overIssue = mode === 'create' && leavesStock && ((available !== null && exceedsAvailable(qty, available)) || blocked !== null);
  const shownAvailable = blocked ?? available;
  // What an issue within the stock leaves: an early look at the cached balance, as the warning is.
  const left = mode === 'create' && leavesStock && available !== null && !overIssue ? stockLeft(available, qty) : null;

  // After "Record another", the picker; after a save, the confirmation's first action (the submit it replaced is gone).
  useEffect(() => {
    const target = focusNext.current;
    if (target === 'confirmation' && confirmation) {
      focusNext.current = null;
      document.getElementById(RECORD_ANOTHER_ID)?.focus();
    } else if (target === 'picker' && !confirmation) {
      focusNext.current = null;
      document.getElementById('movement-item')?.focus();
    }
  }, [confirmation]);

  /** A submit that found problems (here or at the server) shows the summary and gives it the focus. */
  function failed() {
    setSummaryShown(true);
    setSubmitCount((n) => n + 1);
  }

  function edited() {
    commandId.current = null;
    setQueued(null);
    setBlocked(null);
    setFormError(null);
    // An edited form is a different issue from the one that was refused.
    setOverPlan(null);
    recheck(null);
  }

  /**
   * Runs the request, then marks the form saved; a refusal is shown against its field, or as a message. With
   * `onNetwork`, a NETWORK failure is handed to it instead of being shown, and so is a gateway 502/503/504: a proxy
   * answering for an API that is not there, before the indicator flips, is the same doubt (final review I3).
   */
  async function send(request: () => Promise<unknown>, onNetwork?: () => void): Promise<boolean> {
    setSaving(true);
    try {
      await request();
      return true;
    } catch (failure) {
      if (onNetwork && (isNetworkFailure(failure) || isGatewayError(failure))) {
        onNetwork();
        return false;
      }
      if (failure instanceof ApiError && failure.code === ERROR_CODES.TAG_NOT_IN_PROJECT_LIST) {
        const field = (failure.details as { field?: string } | undefined)?.field;
        if (field === 'block' || field === 'floor' || field === 'element') {
          setRefusedTags({ [field]: true });
          failed();
          return false;
        }
      }
      if (failure instanceof ApiError && failure.code === ERROR_CODES.PLAN_APPROVAL_REQUIRED && attempted.current) {
        const lines = (failure.details as { lines?: OverPlanLine[] } | undefined)?.lines;
        setOverPlan({ lines: Array.isArray(lines) ? lines : [], body: attempted.current });
        setApprovalReason(mode === 'correct' ? changeReason.trim() : '');
        setApprovalReasonError(false);
        return false;
      }
      const refusedCustom = customFieldIssues(failure);
      if (refusedCustom.length > 0) {
        setCustomErrors(refusedCustom);
        failed();
        // A refused key the form does not show: say so at form level and read the definitions again.
        if (refusedCustom.some((i) => !(customDefs ?? []).some((d) => d.key === i.key))) {
          setFormError(forCode(ERROR_CODES.CUSTOM_FIELD_INVALID));
          setDefsRead((n) => n + 1);
        }
        return false;
      }
      const mapped = movementFieldErrors(serverFields(failure), mode !== 'create');
      if (Object.keys(mapped).length > 0) {
        setErrors(mapped);
        refusedByServer.current = true;
        failed();
      } else setFormError(forError(failure));
      // The server's refusal stands. The cache that let the attempt look fine is re-read, not trusted again.
      if (failure instanceof ApiError && failure.code === ERROR_CODES.INSUFFICIENT_STOCK) void loadBalance();
      return false;
    } finally {
      setSaving(false);
    }
  }

  /**
   * D-245: an entry that waits on this phone is judged only when it syncs, so a required custom field left blank is
   * said now, while the person can still fill it in. An entry sent straight to the server is the server's to judge.
   */
  function missesCustomField(): boolean {
    const missing = hasCustomFields ? missingCustomFields(customDefs ?? [], customValues) : [];
    if (missing.length === 0) return false;
    setCustomErrors(missing);
    failed();
    return true;
  }

  /** What the form holds, as `buildEntry` takes it: the one source for the submit and for the quantity's blur check. */
  function entryValues() {
    return {
      type, projectId, itemId: item?.id ?? '', qty, date, price, priceOffered, expiryDate, expiryOffered, supplier, docNo,
      // A new entry never sends a tag the company hides: the form does not show it, so only a restored value could fill it.
      tags: resolveTags(prefill ? tags : { ...tags, ...Object.fromEntries(hiddenIssueFields.map((field) => [field, ''])) }, projectLists),
      ...(hasCustomFields ? { customFields: customFieldsBody(customDefs ?? [], customValues, 'create') } : {}),
      returnReason, returnNote, sourceMovementId: sourceId, direction, reason: adjustReason,
      // O3 (D-106): the stored price is re-sent only on the same item; it was set per unit of that item.
      ...(mode === 'create' ? {} : { changeReason, originalOccurredAt: prefill?.occurredAt, keptPrice: item?.id === prefill?.itemId ? prefill?.unitPrice : null }),
      // B3: Edit and retry keeps the refused entry's instant unless the user changed its day.
      ...(retry ? { originalOccurredAt: retry.prefill.occurredAt } : {}),
    };
  }

  // M32 ruling 5: a message shown goes at the edit that puts it right; one that is still true, or new, waits for the submit.
  const refusedByServer = useRef(false);
  const recheck = useRecheck<null>(() => {
    // A server's refusal is not for this check to take away: the client saw nothing wrong with the value.
    if (Object.keys(errors).length === 0 || refusedByServer.current) return;
    const built = buildEntry(entryValues(), new Date(), timeZone);
    const still = built.ok ? {} : built.errors;
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => still[field as EntryField])) as EntryErrors);
  });

  /**
   * Leaving an edited quantity says what a submit would, for the quantity alone. Never moves the focus. Silent when
   * the focus goes to the submit button (blurIntoSubmit): the submit validates it anyway.
   */
  function onQtyBlur(event: FocusEvent<HTMLInputElement>) {
    if (blurIntoSubmit(event) || !takeChanged('qty')) return;
    const built = buildEntry(entryValues(), new Date(), timeZone);
    const invalid = !built.ok && Boolean(built.errors.qty);
    setErrors((current) => {
      const next = { ...current };
      if (invalid) next.qty = true;
      else delete next.qty;
      return next;
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    refusedByServer.current = false;
    setErrors({});
    setRefusedTags({});
    setCustomErrors([]);
    setFormError(null);
    setQueued(null);
    setBlocked(null);
    setSyncFirst(false);
    clearChanged();
    setOverPlan(null);

    // Ruling T5-f: a correction or edit request goes straight to the server, so it must not overtake entries still
    // waiting in this user's outbox (the movement it changes may be one of them, or depend on one).
    if (mode !== 'create' && offlineCtx) {
      setSaving(true);
      let waiting = true;
      try {
        waiting = await offlineCtx.hasPending();
      } finally {
        setSaving(false);
      }
      if (waiting) {
        setSyncFirst(true);
        return;
      }
    }

    if (mode === 'request' && kind === 'VOID') {
      if (!isValidReason(changeReason)) {
        setErrors({ changeReason: true });
        failed();
        return;
      }
      if (await send(() => api.createEditRequest({ kind: 'VOID', movementId: prefill!.id, reason: changeReason.trim() }))) setDone(true);
      return;
    }

    const built = buildEntry(entryValues(), new Date(), timeZone);
    if (!built.ok) {
      setErrors(built.errors);
      failed();
      return;
    }

    if (mode === 'correct') {
      // H-R1: a storekeeper's raising correction can be held for the plan; keep the refused body for the request.
      attempted.current = built.type === MovementType.ISSUE ? (built.body as IssueBody) : null;
      if (await send(() => api.correctMovement(prefill!.id, { reason: built.changeReason!, replacement: built.body }))) setDone(true);
    } else if (mode === 'request') {
      const request = { kind: 'CORRECT' as const, movementId: prefill!.id, reason: built.changeReason!, replacement: built.body };
      if (await send(() => api.createEditRequest(request))) setDone(true);
    } else {
      attempted.current = built.type === MovementType.ISSUE ? (built.body as IssueBody) : null;
      // D-046: one client id per submit. It rides on the direct POST, and becomes the queued command's id if that POST
      // fails with NETWORK, so a POST that did reach the server is answered DUPLICATE at sync, never doubled
      // (Review Focus 1). Outside the OfflineProvider there is no outbox, and the POST is today's.
      commandId.current ??= newId();
      const id = commandId.current;
      if (retry) {
        if (missesCustomField()) return;
        // B3 Edit and retry: always queued under a new id, replacing the issue in the same transaction; then back to /sync.
        if (await queue(built.type, built.body, id, true, retry.issueId)) {
          remember(built.body.projectId);
          allowLeave();
          void navigate('/sync', { state: { notice: 'requeued' } });
        }
        return;
      }
      // Busy before the outbox read, as `send` was before it: a second tap must not start a second entry.
      setSaving(true);
      let mustQueue = false;
      try {
        mustQueue = Boolean(offlineCtx && (!offlineCtx.online || await offlineCtx.hasPending()));
      } finally {
        setSaving(false);
      }
      if (mustQueue) {
        if (missesCustomField()) return;
        // Offline, or (B3) earlier entries are still queued: a direct POST must not overtake them.
        if (!(await queue(built.type, built.body, id, true))) return;
      } else {
        const body = offlineCtx ? { ...built.body, clientCommandId: id } : built.body;
        // Ruling F-2: sent only as the user who submitted it. A session that has become another user's refuses it
        // with USER_CHANGED (shown, nothing queued) rather than recording it under their name.
        const as = userId ? { expectUserId: userId } : undefined;
        let unreachable = false;
        const ok = await send(() => {
          switch (built.type) {
            case MovementType.ISSUE: return api.createIssue(body as IssueBody, as);
            case MovementType.RECEIPT: return api.createReceipt(body as ReceiptBody, as);
            case MovementType.RETURN_FROM_SITE: return api.createReturnFromSite(body as ReturnFromSiteBody, as);
            case MovementType.RETURN_TO_SUPPLIER: return api.createReturnToSupplier(body as ReturnToSupplierBody, as);
            case MovementType.ADJUSTMENT: return api.createAdjustment(body as AdjustmentBody, as);
            default: return api.createOpeningBalance(body as OpeningBalanceBody, as);
          }
        }, offlineCtx ? () => { unreachable = true; } : undefined);
        if (unreachable) {
          // The POST may have landed before the connection dropped, so the early check cannot refuse it here.
          if (!(await queue(built.type, built.body, id, false))) return;
        } else {
          if (!ok) return;
          confirm(built.type, built.body);
        }
      }
      remember(built.body.projectId);
      if (built.type === MovementType.ISSUE) rememberTags(built.body as IssueBody);
      // Ready for the next one: the item, quantity and apartment are what change between entries, so they are
      // cleared (a stale item is how the wrong one gets issued); type, project and date carry over, and so do the
      // supplier and the delivery note: one delivery is usually several items.
      setItem(null);
      setQty('');
      // The apartment is specific to one entry; block, floor and element stay for the run of issues on that floor.
      setTags((current) => ({ ...current, apartment: '' }));
      setCustomValues({});
      setPrice('');
      setExpiryDate('');
      setReturnNote('');
      setSourceId('');
      setAdjustReason('');
      commandId.current = null;
    }
  }

  /**
   * Shows the confirmation of an entry recorded online, then reads the ledger's balance again through the call that
   * fills the available line (`api.stockBalance`): the POST answers with the movement, not the balance. The read is
   * the server's figure, never one worked out here; if it fails, the confirmation stands without it. Its result is
   * announced once, through the app's live region, and the focus moves to "Record another".
   */
  function confirm(entryType: EntryType, body: EntryBody) {
    if (!item) return;
    const run = ++confirmRun.current;
    const snapshot: Confirmation = {
      type: entryType,
      item: { id: item.id, code: item.code, name: displayName(item, locale), unit: item.unit },
      projectId: body.projectId,
      qty: body.qty,
    };
    markUsed();
    setConfirmation(snapshot);
    focusNext.current = 'confirmation';
    const say = (balance: string | null) => {
      const values = { type: t(`movements:types.${entryType}`), qty: formatQtyUnit(snapshot.qty, snapshot.item.unit, locale), code: snapshot.item.code };
      announce(balance === null
        ? t('movements:entry.confirm.announce', values)
        : t('movements:entry.confirm.announceBalance', { ...values, balance: formatQtyUnit(balance, snapshot.item.unit, locale) }));
    };
    api.stockBalance(body.itemId, body.projectId).then(
      (read) => {
        if (run !== confirmRun.current) return;
        setConfirmation((current) => (current ? { ...current, balance: read.qty } : current));
        say(read.qty);
      },
      () => {
        if (run !== confirmRun.current) return;
        setConfirmation((current) => (current ? { ...current, balance: null } : current));
        say(null);
      },
    );
  }

  /** "Record another": the form, already cleared for the next entry, comes back with the focus in the item picker. */
  function recordAnother() {
    confirmRun.current += 1;
    setConfirmation(null);
    focusNext.current = 'picker';
  }

  /** The block, floor and element of an issue just saved or queued, for this user's next issue in its project. */
  function rememberTags(body: IssueBody) {
    if (!userId) return;
    movementTags.write(userId, body.projectId, { block: body.block, floor: body.floor, element: body.element });
  }

  /** The item just saved or queued heads this user's recent items in its project, for the picker's empty box. */
  function remember(entryProjectId: string) {
    if (!userId || !item) return;
    recentItems.push(userId, entryProjectId, { id: item.id, code: item.code, nameEn: item.nameEn, nameAr: item.nameAr, unit: item.unit });
  }

  /** "Sync now" from the T5-f refusal: the notice goes once the outbox is empty. */
  async function syncWaiting() {
    if (!offlineCtx) return;
    await offlineCtx.syncNow();
    if (!(await offlineCtx.hasPending())) setSyncFirst(false);
  }

  /**
   * Queues a new entry in the outbox under `id` (D-046). Its payload is the very body the direct POST sends, less the
   * client id, which is the command's own id. An entry that takes stock out is first held against the cached figure
   * less what is already queued: over a fresh cache an over-issue is refused with the online message (when `mayRefuse`),
   * over a stale one it is queued with a warning (B8). An entry near the back-date limit is queued with a warning (B6).
   */
  async function queue(entryType: EntryType, body: EntryBody, id: string, mayRefuse: boolean, replacesIssueId?: string): Promise<boolean> {
    setSaving(true);
    try {
      // Unreachable from the screen (the form needs a session and only queues inside the provider), but never silent.
      if (!offlineCtx || !userId) {
        setFormError(forCode(ERROR_CODES.UNAUTHENTICATED));
        return false;
      }
      let stale = false;
      if (leavesStock) {
        const check = await earlyBalanceCheck({ userId, projectId: body.projectId, itemId: body.itemId, qty: body.qty });
        if (check.status === 'block' && mayRefuse) {
          setBlocked(check.available);
          setFormError(forCode(ERROR_CODES.INSUFFICIENT_STOCK));
          return false;
        }
        stale = check.status !== 'ok';
      }
      await offlineCtx.enqueue({ id, type: entryType, payload: body, ...(item ? { item: { code: item.code, nameEn: item.nameEn, nameAr: item.nameAr, unit: item.unit } } : {}), ...(replacesIssueId ? { replacesIssueId } : {}) });
      // A stores manager may back-date past the limit (section 7.2), so only the others are warned.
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

  /** Files the refused issue, unchanged, as an ISSUE edit request (a CORRECT one in correct mode) with the storekeeper's reason (D-026). */
  async function requestApproval() {
    if (!overPlan) return;
    if (!isValidReason(approvalReason)) {
      setApprovalReasonError(true);
      return;
    }
    setApprovalReasonError(false);
    const reason = approvalReason.trim();
    // In correct mode the refused body is the replacement of a CORRECT request on this movement (shared createEditRequestSchema).
    const request = mode === 'correct'
      ? { kind: 'CORRECT' as const, movementId: prefill!.id, reason, replacement: overPlan.body }
      : { kind: 'ISSUE' as const, reason, proposed: overPlan.body };
    if (await send(() => api.createEditRequest(request))) setDone(true);
  }

  const errorText = (key: keyof EntryErrors) => (errors[key] ? t(`movements:entry.errors.${key}`) : undefined);
  // The summary lists every problem the form shows, in the page's order, each linked to its control. The over-issue
  // warning is not an entry (D-097). Shown only once a submit has failed; after that a blur may change an entry's text.
  // An entry that names a field the reader may not tell apart by its text alone (a tag, a custom field) leads with the label.
  const labelled = (label: string, text: string) => `${t('common:table.cellLabel', { label })} ${text}`;
  const entryOf = (key: keyof EntryErrors) => { const message = errorText(key); return message ? [{ fieldId: FIELD_IDS[key], message }] : []; };
  const current = summaryShown
    ? [
        ...entryOf('project'),
        ...entryOf('item'),
        ...(['block', 'floor', 'apartment', 'element', 'supervisor'] as const).flatMap((field) =>
          refusedTags[field] ? [{ fieldId: `movement-${field}`, message: labelled(t(`movements:entry.tags.${field}`), forCode(ERROR_CODES.TAG_NOT_IN_PROJECT_LIST)) }] : []),
        ...(['qty', 'returnReason', 'returnNote', 'direction', 'reason', 'price', 'expiry'] as const).flatMap(entryOf),
        // Definition order, which is the order the inputs are drawn in.
        ...(customDefs ?? []).flatMap((def) => {
          const issue = customErrors.find((e) => e.key === def.key);
          return issue ? [{ fieldId: `custom-${def.key}`, message: labelled(fieldLabel(def, locale), customFieldReasonText(i18n, issue.reason)) }] : [];
        }),
        // One entry for the date: a future day if that is the problem, else a blank or invalid one.
        ...(errorText('future') ? entryOf('future') : entryOf('date')),
        ...entryOf('changeReason'),
      ]
    : [];
  // While the request that follows a failed submit is out, the summary stays as it was (errors are cleared at submit,
  // and a list that disappears and returns would jump the page); the outcome then replaces it.
  const lastSummary = useRef(current);
  if (current.length > 0) lastSummary.current = current;
  const summary = current.length === 0 && saving && summaryShown ? lastSummary.current : current;
  // A submit that ended with nothing to list (saved, queued, a form-level message) retires the summary. Not between
  // the steps of one submit (`saving` drops briefly between the outbox read and the request), only at an outcome.
  const outcomeKnown = saved || formError !== null || overPlan !== null || syncFirst;
  useEffect(() => {
    if (summaryShown && !saving && current.length === 0 && outcomeKnown) setSummaryShown(false);
  }, [summaryShown, saving, current.length, outcomeKnown]);
  // Daily use first. A correction (Adjustment, Opening balance) is rarer and stores-manager only: its own group.
  const typeOptions: string[] = prefill
    ? [type]
    : [MovementType.ISSUE, MovementType.RECEIPT, MovementType.RETURN_FROM_SITE, MovementType.RETURN_TO_SUPPLIER];
  const correctionOptions: string[] = !prefill && role === Role.STORES_MANAGER ? [MovementType.ADJUSTMENT, MovementType.OPENING_BALANCE] : [];
  const typeOption = (option: string) => ({ value: option, label: t(`movements:types.${option}`) });
  const onTypeChange = (value: string) => {
    if (value === type) return;
    setType(value as EntryType);
    setPrice('');
    setSupplier('');
    setDocNo('');
    setSourceId('');
    setErrors({});
    // A refused tag belongs to an issue's fields, which the new type does not show.
    setRefusedTags({});
    setSummaryShown(false);
    edited();
  };
  const warningId = 'movement-over-issue';
  const availableId = 'movement-available';
  const today = dayInZone(new Date(), timeZone);
  // Said online as well as when queued: a day before today is easy to leave set from the last entry.
  const backdated = mode === 'create' && date !== '' && date < today;

  if (confirmation) {
    // Each line isolates its user-supplied part (the item, the unit), so a Latin name cannot reorder an Arabic line:
    // the item through isolateName, the unit inside formatQtyUnit.
    const amount = (key: string, value: string) => t(key, { qty: formatQtyUnit(value, confirmation.item.unit, locale) });
    return (
      <section aria-labelledby="movement-confirmation-title" className="space-y-4">
        <h2 id="movement-confirmation-title" className="flex items-center gap-3 text-2xl font-semibold tracking-tight text-ink rtl:tracking-normal">
          <CircleCheck aria-hidden className="h-8 w-8 shrink-0 animate-pop text-success-600" />
          {t('movements:entry.saved')}
        </h2>
        <div className="space-y-1.5 rounded-control bg-surface p-4 text-md text-ink" data-testid="movement-confirmation">
          <p>{t('movements:entry.confirm.type', { type: t(`movements:types.${confirmation.type}`) })}</p>
          <p>{isolateName(t, 'movements:entry.confirm.item', `${confirmation.item.code} ${confirmation.item.name}`)}</p>
          <p>{amount('movements:entry.confirm.qty', confirmation.qty)}</p>
          {typeof confirmation.balance === 'string' && (
            <p className="font-semibold">{amount('movements:entry.confirm.balance', confirmation.balance)}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button id={RECORD_ANOTHER_ID} className="min-h-11" onClick={recordAnother}>{t('movements:entry.confirm.recordAnother')}</Button>
          <Link
            to={`/items/${confirmation.item.id}/card?projectId=${confirmation.projectId}`}
            className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brand-700 underline"
          >
            {t('movements:entry.confirm.openCard')}
          </Link>
        </div>
      </section>
    );
  }

  if (done) {
    return (
      <div className="space-y-3">
        <p role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
          {t(mode === 'correct' ? 'movements:entry.mode.correctSaved' : 'movements:entry.mode.requestSaved')}
        </p>
        {item && <Link to={`/items/${item.id}/card`} className={BACK_LINK}>{t('movements:entry.mode.back')}</Link>}
      </div>
    );
  }

  return (
    <>
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="entry-form space-y-5">
      <ErrorSummary id="movement-form-errors" errors={summary} focusKey={submitCount} />
      {syncFirst && (
        <div role="alert" className="space-y-2 animate-settle rounded-control bg-warning-50 px-4 py-3 text-md text-warning-700">
          <p>{t('offline:syncFirst.body')}</p>
          <Button variant="ghost" className="min-h-11" loading={offlineCtx?.syncing} onClick={() => void syncWaiting()}>{t('offline:syncFirst.action')}</Button>
        </div>
      )}
      {queued && (
        <div role="status" className="space-y-1 animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
          <p>{t('offline:queued.saved')}</p>
          {queued.stale && <p className="font-semibold text-warning-700">{t('offline:queued.staleBalance')}</p>}
          {queued.backdate && <p className="font-semibold text-warning-700">{t('offline:queued.backdate')}</p>}
        </div>
      )}

      {mode === 'request' && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-ink">{t('movements:entry.mode.kind')}</legend>
          {(['CORRECT', 'VOID'] as const).map((option) => (
            <label key={option} className="flex min-h-11 items-center gap-2 text-base">
              <input type="radio" name="edit-kind" checked={kind === option} onChange={() => { setKind(option); setErrors({}); edited(); }} />
              {t(option === 'CORRECT' ? 'movements:entry.mode.kindCorrect' : 'movements:entry.mode.kindVoid')}
            </label>
          ))}
        </fieldset>
      )}

      {editing && (
        <>
          <div className="space-y-3">
            {/* A transfer is not a movement this form records: it has its own screen, so it sits beside the types as a link. */}
            <div data-tour="movement-type" className="flex flex-wrap items-end gap-3">
              <SegmentedControl
                name="movement-type"
                label={t('movements:entry.type')}
                value={type}
                options={typeOptions.map(typeOption)}
                onChange={onTypeChange}
              />
              {!prefill && (
                <Link to="/transfers/new" className={`${buttonClass('secondary', 'md')} inline-flex items-center`}>
                  {t('movements:entry.transfer')}
                </Link>
              )}
            </div>
            {correctionOptions.length > 0 && (
              // Shares the one `value`: exactly one option is checked across both groups; arrows stay inside each.
              <SegmentedControl
                name="movement-correction-type"
                label={t('movements:entry.corrections')}
                value={type}
                options={correctionOptions.map(typeOption)}
                onChange={onTypeChange}
              />
            )}
          </div>

          <SelectField
            id="movement-project"
            label={t('movements:entry.project')}
            className="min-h-11"
            value={projectId}
            required
            error={errorText('project')}
            // A correction stays in its movement's project; the server refuses a replacement that moves it. Edit and retry may move it.
            disabled={mode !== 'create' && Boolean(prefill)}
            onChange={(event) => { setProjectId(event.target.value); setSourceId(''); setTags(NO_TAGS); setRefusedTags({}); edited(); }}
          >
            <option value="">{t('movements:entry.projectPlaceholder')}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>

          <ItemPicker required projectId={projectId || undefined} selected={item} onSelect={(picked) => { setItem(picked); setExpiryDate(''); setSourceId(''); edited(); }} onClear={() => { commandId.current = null; setItem(null); setExpiryDate(''); setSourceId(''); }} error={errorText('item')} />
          {/* Said on picking it, not after the whole form (D-218). Stock may still leave, to run it down. */}
          {item && !item.active && !leavesStock && <Alert tone="warning">{t('errors:ITEM_INACTIVE')}</Alert>}
          {/* Not in a correction: the movement being replaced is still in the balance, so the figure would be short by it. */}
          {mode === 'create' && item && available !== null && (
            <p id={availableId} className="text-sm font-semibold text-ink">
              {t('movements:entry.available', { qty: formatQtyUnit(available, item.unit, locale) })}
            </p>
          )}

          {type === MovementType.ISSUE && projectLists && (
            <IssueFields
              lists={projectLists}
              tags={tags}
              onChange={(field, value) => { setTags((current) => ({ ...current, [field]: value })); setRefusedTags({}); edited(); }}
              refused={refusedTags}
              hiddenIssueFields={hiddenIssueFields}
            />
          )}

          {type === MovementType.RETURN_FROM_SITE && item && projectId && (
            <ReturnSourcePicker projectId={projectId} itemId={item.id} unit={item.unit} value={sourceId} onChange={(id) => { setSourceId(id); edited(); }} />
          )}

          <Field
            id="movement-qty"
            label={item ? isolateName(t, 'movements:entry.qtyWithUnit', item.unit) : t('movements:entry.qty')}
            required
            error={errorText('qty')}
            invalid={overIssue}
            describedBy={[mode === 'create' && item && available !== null ? availableId : null, overIssue ? warningId : null].filter(Boolean).join(' ') || undefined}
          >
            <QtyInput value={qty} onBlur={onQtyBlur} onValue={(value) => { markChanged('qty'); setQty(value); edited(); }} />
          </Field>
          {left !== null && item && (
            <p data-testid="movement-left" className="text-md text-ink-muted">{t('movements:entry.left', { qty: formatQtyUnit(left, item.unit, locale) })}</p>
          )}
          {overPlan && (
            <section aria-labelledby="over-plan-title" className="space-y-3 rounded-control bg-warning-50 p-3 text-sm text-warning-700">
              <h2 id="over-plan-title" className="font-semibold">{t('movements:entry.overPlan.title')}</h2>
              <p>{t('movements:entry.overPlan.intro')}</p>
              <ul className="list-disc space-y-1 ps-5" data-testid="over-plan-lines">
                {overPlan.lines.map((line) => (
                  <li key={line.planLineId}>
                    {t('movements:entry.overPlan.line', {
                      planned: formatQty(line.planned, locale),
                      actual: formatQty(line.actual, locale),
                      requested: formatQty(line.requested, locale),
                    })}
                  </li>
                ))}
              </ul>
              <Field id="approval-reason" label={t('movements:entry.overPlan.reason')} required error={approvalReasonError ? t('movements:entry.errors.changeReason') : undefined}>
                <Input className="min-h-11" value={approvalReason} onChange={(event) => { setApprovalReason(event.target.value); setApprovalReasonError(false); }} />
              </Field>
              <Button writes loading={saving} className="min-h-11" onClick={() => void requestApproval()}>{t('movements:entry.overPlan.request')}</Button>
            </section>
          )}
          {overIssue && item && shownAvailable !== null && (
            <p id={warningId} role="status" className="animate-settle rounded-control bg-warning-50 px-4 py-3 text-md text-warning-700">
              {t('movements:entry.overIssue', { qty: formatQtyUnit(shownAvailable, item.unit, locale) })}
            </p>
          )}

          {(type === MovementType.RETURN_FROM_SITE || type === MovementType.RETURN_TO_SUPPLIER) && (
            <ReturnFields
              reason={returnReason}
              note={returnNote}
              onReason={(value) => { setReturnReason(value); edited(); }}
              onNote={(value) => { setReturnNote(value); edited(); }}
              reasonError={errorText('returnReason')}
              noteError={errorText('returnNote')}
            />
          )}

          {type === MovementType.ADJUSTMENT && (
            <AdjustmentFields
              direction={direction}
              reason={adjustReason}
              onDirection={(value) => { setDirection(value); if (value === 'OUT') setPrice(''); edited(); }}
              onReason={(value) => { setAdjustReason(value); edited(); }}
              directionError={errorText('direction')}
              reasonError={errorText('reason')}
            />
          )}

          {priceOffered && (
            <Field
              id="movement-price"
              label={t(type === MovementType.RECEIPT ? 'movements:entry.price' : 'movements:entry.cost', { currency })}
              hint={type === MovementType.RECEIPT ? t('movements:entry.priceHint') : undefined}
              error={errorText('price')}
            >
              <Input ltr className="min-h-11" inputMode="decimal" value={price} onChange={(event) => { setPrice(westernDigits(event.target.value)); edited(); }} />
            </Field>
          )}

          {supplierOffered && (
            <SupplierFields
              projectId={projectId}
              supplier={supplier}
              docNo={docNo}
              onSupplier={(value) => { setSupplier(value); edited(); }}
              onDocNo={(value) => { setDocNo(value); edited(); }}
            />
          )}

          {expiryOffered && (
            <Field id="movement-expiry" label={t('movements:entry.expiry')} hint={t('movements:entry.expiryHint')} error={errorText('expiry')}>
              <Input ltr type="date" className="min-h-11" value={expiryDate} onChange={(event) => { setExpiryDate(event.target.value); edited(); }} />
            </Field>
          )}

          {hasCustomFields && (
            <CustomFieldInputs
              entity={CustomFieldEntity.MOVEMENT}
              definitions={customDefs}
              values={customValues}
              onChange={(values) => { setCustomValues(values); setCustomErrors([]); edited(); }}
              errors={customErrors}
            />
          )}

          <Field id="movement-date" label={t('movements:entry.date')} required hint={backdated ? t('movements:entry.backdated') : undefined} error={errorText('future') ?? errorText('date')}>
            <Input ltr type="date" className="min-h-11" value={date} min={earliest} max={today} onChange={(event) => { setDate(event.target.value); edited(); }} />
          </Field>
        </>
      )}

      {mode !== 'create' && (
        <Field id="movement-change-reason" label={t('movements:entry.mode.changeReason')} required error={errorText('changeReason')}>
          <Input className="min-h-11" value={changeReason} onChange={(event) => { setChangeReason(event.target.value); edited(); }} />
        </Field>
      )}

      {/* Below sm the submit row stays in reach at the foot of the screen, directly above the bottom bar; index.css sets
          its inset (no utility competes with it) and gives the page scroll padding to match, so a focused field never
          sits behind either bar. */}
      <div className="entry-submit-bar sticky z-10 -mx-4 space-y-2 bg-card/95 px-4 pt-3 sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:pt-0">
        {/* Beside the button just pressed (D-217): at the top of a long form a refusal was out of sight. */}
        {formError && <Alert>{formError}</Alert>}
        <ReadOnlyReason />
        <Button type="submit" writes loading={saving} className="!min-h-14 w-full !text-lg">
          {t(mode === 'correct' ? 'movements:entry.mode.submitCorrection' : mode === 'request' ? 'movements:entry.mode.submitRequest' : retry ? 'offline:retry.submit' : 'movements:entry.submit')}
        </Button>
      </div>
    </form>
    {guard}
    </>
  );
}
