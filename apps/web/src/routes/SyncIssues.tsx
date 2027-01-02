import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import {
  CustomFieldEntity, dayInZone, ENTRY_MOVEMENT_TYPES, ERROR_CODES, formatPercent, formatQty, formatQtyUnit, Role, SyncCommandType, type LocaleValue,
} from '@raseed/shared';
import { useApi, type IssueBody, type OverPlanLine } from '../api/queries';
import { DEFAULT_CURRENCY } from '@raseed/shared';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { customFieldIssuesIn, useErrorText } from '../auth/formErrors';
import { customFieldReasonText, fieldLabel } from '../components/CustomFieldInputs';
import { AppShell } from '../components/shell/AppShell';
import { isolateName, isolateValues } from '../components/isolateName';
import { displayName, isolatedItemName } from '../components/itemName';
import { formatInstant, formatRelative } from '../components/relativeTime';
import { isValidReason, movementFieldErrors, nearBackdateLimit, returnDateErrors } from '../components/movementBody';
import { refusedLineOf, severalFieldErrors } from '../components/severalBody';
import { Alert } from '../components/ui/Alert';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { CONTROL } from '../components/ui/control';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import type { OutboxCommand, SyncIssue } from '../offline/db';
import { useOffline } from '../offline/OfflineProvider';
import { listIssues, listMine, onOutboxChange } from '../offline/outbox';
import { readReference, type CachedReference } from '../offline/reference';
import { readStoragePersisted } from '../offline/session';
import { unsyncedTooLong } from '../offline/sync';
import { Page } from '../components/ui/Page';

/** Over this share of the browser's quota, the page warns before entries fail to save (audit 07). */
const QUOTA_WARN_RATIO = 0.8;

/** The share of the quota in use, or null where the browser cannot say (no StorageManager, no estimate, no quota). */
async function storageUseRatio(): Promise<number | null> {
  const storage = typeof navigator === 'undefined' ? undefined : (navigator.storage as StorageManager | undefined);
  if (typeof storage?.estimate !== 'function') return null;
  const { usage, quota } = await storage.estimate();
  return typeof usage === 'number' && typeof quota === 'number' && quota > 0 ? usage / quota : null;
}

const ENTRY_TYPES = new Set<string>(ENTRY_MOVEMENT_TYPES);

/**
 * The sync page (D-046, Task 7): the signed-in user's entries waiting to sync, other users' waiting
 * counts, and the entries the server refused (sync issues), each with its reason and the actions
 * Retry, Edit and retry, Discard and, for an over-plan issue, Request approval. Works offline: names
 * come from the reference cache, never from the server.
 */
export function SyncIssues() {
  const { t, i18n } = useTranslation(['offline', 'common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const timeZone = useCompanyTimeZone();
  const offlineCtx = useOffline();
  const { forCode, referenceFor } = useErrorText();
  const userId = session?.user.id;
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [pending, setPending] = useState<OutboxCommand[]>([]);
  const [issues, setIssues] = useState<SyncIssue[] | null>(null);
  const [reference, setReference] = useState<CachedReference | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  // Another user's rows are never shown: the lists are emptied the moment the user changes (fix round 1).
  useEffect(() => {
    setPending([]);
    setIssues(null);
    setReference(null);
  }, [userId]);

  // The user the page shows now; a load that finishes after a user switch is dropped (round 2).
  const currentUser = useRef(userId);
  currentUser.current = userId;
  const load = useCallback(async () => {
    if (!userId) return;
    const [mine, refused, cache] = await Promise.all([listMine(userId), listIssues(userId), readReference(userId).catch(() => null)]);
    if (currentUser.current !== userId) return;
    setPending(mine);
    setIssues(refused);
    setReference(cache);
  }, [userId]);

  useEffect(() => {
    void load();
    return onOutboxChange(() => { void load(); });
  }, [load]);

  useEffect(() => {
    readStoragePersisted().then(setPersisted, () => setPersisted(null));
  }, []);

  const [storageRatio, setStorageRatio] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    storageUseRatio().then((ratio) => { if (active && ratio !== null) setStorageRatio(ratio); }, () => undefined);
    return () => { active = false; };
  }, [pending.length]);

  const online = offlineCtx?.online ?? true;
  const lastError = offlineCtx?.lastError ?? null;
  const backdateLimit = reference?.data.company.backdateLimitDays ?? null;
  const lastRefreshedAt = offlineCtx?.lastRefreshedAt ?? null;
  const oldestPendingAt = pending[0] ? Date.parse(pending[0].createdAt) : null;

  return (
    <AppShell>
      <Page width="reading">
        <PageHeader title={t('sync.title')} />

        {notice === 'requeued' && (
          <p role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">{t('sync.requeued')}</p>
        )}
        {persisted === false && <p className="text-sm text-warning-700" data-testid="storage-notice">{t('sync.notPersisted')}</p>}
        {storageRatio !== null && storageRatio > QUOTA_WARN_RATIO && (
          <Alert tone="warning">
            <span data-testid="quota-warning">{t('sync.quota', { percent: formatPercent(Math.round(storageRatio * 100), locale) })}</span>
          </Alert>
        )}

        <Card>
          <section aria-labelledby="sync-status" className="space-y-2">
            <h2 id="sync-status" className="sr-only">{t('sync.statusTitle')}</h2>
            <p className="text-sm text-ink-muted">{online ? t('indicator.online') : t('sync.offline')}</p>
            {lastRefreshedAt !== null && (
              <p className="text-sm text-ink-muted" data-testid="last-refreshed">
                {t('sync.lastRefreshed', {
                  relative: formatRelative(lastRefreshedAt, Date.now(), locale),
                  time: formatInstant(lastRefreshedAt, timeZone, locale),
                })}
              </p>
            )}
            {unsyncedTooLong(oldestPendingAt) && (
              <Alert tone="warning"><span data-testid="unsynced-age">{t('sync.tooLong')}</span></Alert>
            )}
            {offlineCtx?.stopped && <Alert tone="warning">{t('sync.signInAgain')}</Alert>}
            {!offlineCtx?.stopped && lastError && (
              <Alert tone="warning">
                {lastError.status === 0
                  ? t('sync.lastError.network')
                  : lastError.status >= 500
                    ? [t('sync.lastError.server'), referenceFor(lastError.requestId)].filter(Boolean).join(' ')
                    : t('sync.lastError.refused', { reason: forCode(lastError.code) })}
              </Alert>
            )}
            {offlineCtx && (
              <Button
                variant="secondary"
                className="min-h-11"
                loading={offlineCtx.syncing}
                disabled={!online || offlineCtx.stopped || pending.length === 0}
                onClick={() => void offlineCtx.syncNow()}
              >
                {t('syncFirst.action')}
              </Button>
            )}
          </section>
        </Card>

        <Card title={t('sync.pendingTitle')} className="space-y-2">
          {pending.length === 0
            ? <EmptyState title={t('sync.pendingEmpty')} body={t('sync.pendingEmptyNext')} />
            : (
              <ul className="space-y-2">
                {pending.map((command) => (
                  <li key={command.id} className="rounded-control border border-slate-200 bg-card p-3 text-sm">
                    <EntrySummary command={command} reference={reference} />
                    {nearLimit(command, backdateLimit, session?.user.role, session?.company.timezone) && (
                      <p className="mt-1 font-semibold text-warning-700">{t('queued.backdate')}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          {(offlineCtx?.waitingFor ?? []).map((w) => (
            <p key={w.userId} className="text-sm text-ink-muted">{isolateName(t, 'offline:sync.waitingFor', w.userName, { count: w.count })}</p>
          ))}
        </Card>

        <Card title={t('sync.issuesTitle')} className="space-y-3">
          {issues !== null && issues.length === 0 && <EmptyState title={t('sync.issuesEmpty')} body={t('sync.issuesEmptyNext')} />}
          {issues?.map((issue) => <IssueCard key={issue.id} issue={issue} reference={reference} online={online} />)}
        </Card>
      </Page>
    </AppShell>
  );
}

/** B6: a pending movement whose day is within one company day of the back-date boundary (not for a stores manager). */
function nearLimit(command: OutboxCommand, limit: number | null, role: string | undefined, timeZone: string | undefined): boolean {
  if (limit === null || role === Role.STORES_MANAGER || !timeZone) return false;
  const occurredAt = (command.payload as { occurredAt?: unknown } | null)?.occurredAt;
  return typeof occurredAt === 'string' && nearBackdateLimit(occurredAt, new Date(), limit, timeZone);
}

// ---- what an entry is, in words -------------------------------------------------------------------

interface EntryFacts {
  typeLabel: string;
  /** Item code and name, or the "not saved on this phone" fallback. */
  item: string;
  /** The same items, code and name apart, so each can be isolated on screen; empty for the fallback. */
  itemParts: { code: string; name: string }[];
  /** Qty with its unit, or null (a transfer receipt has lines). */
  qty: string | null;
  qtyNumber: string | null;
  unit: string | null;
  date: string | null;
  project: string;
  /** A transfer receipt's two projects, so each can be isolated on screen; `project` reads "Karen to Westlands". */
  route: { from: string; to: string } | null;
  /** The entry's own reason (a return's or an adjustment's), if any. */
  entryReason: string | null;
  /** An entry of several items (D-240), line by line: the item's name for a plain sentence, its unit, and what to show of it. */
  lines: { name: string; unit: string | null; qty: string | null; detail: string }[];
  /** Type-specific fields for Copy details: direction, price or cost, expiry, issue tags (fix round 1). */
  extra: [label: string, value: string][];
}

/** The commands of several items, by the single entry each is made of. */
const LINES_OF: Partial<Record<string, string>> = { [SyncCommandType.RECEIPT_LINES]: SyncCommandType.RECEIPT, [SyncCommandType.ISSUE_LINES]: SyncCommandType.ISSUE };

const itemSeparator = (locale: LocaleValue) => (locale === 'ar' ? '، ' : ', ');

function useEntryFacts() {
  const { t, i18n } = useTranslation(['offline', 'movements', 'common']);
  const timeZone = useCompanyTimeZone();
  const sessionCurrency = useAuth().session?.company.currency;
  const locale = i18n.language as LocaleValue;
  return useCallback((command: Pick<OutboxCommand, 'type' | 'payload' | 'item' | 'items'>, reference: CachedReference | null): EntryFacts => {
    const p = (command.payload ?? {}) as Record<string, unknown>;
    // A queued entry shows the company's current label: it is a label, never converted.
    const currency = t(`common:currency.${sessionCurrency ?? reference?.data.company.currency ?? DEFAULT_CURRENCY}`);
    const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
    const occurredAt = str(p.occurredAt);
    const date = occurredAt ? dayInZone(occurredAt, timeZone) : null;
    if (command.type === SyncCommandType.TRANSFER_RECEIVE) {
      const transfer = reference?.data.incomingTransfers.find((x) => x.id === p.transferId);
      return {
        typeLabel: t('offline:sync.transferReceipt'),
        item: transfer
          ? transfer.lines.map((l) => `${l.item.code} ${displayName(l.item, locale)}`).join(itemSeparator(locale))
          : t('offline:sync.transferUnknown'),
        itemParts: transfer ? transfer.lines.map((l) => ({ code: l.item.code, name: displayName(l.item, locale) })) : [],
        qty: null, qtyNumber: null, unit: null,
        date,
        project: transfer ? t('offline:sync.fromTo', { from: transfer.from.name, to: transfer.to.name }) : t('offline:sync.unknownProject'),
        route: transfer ? { from: transfer.from.name, to: transfer.to.name } : null,
        entryReason: null,
        lines: [],
        extra: [],
      };
    }
    const singleType = LINES_OF[command.type];
    const rawLines = singleType && Array.isArray(p.lines) ? (p.lines as Record<string, unknown>[]) : [];
    const lines = rawLines.map((line, i) => {
      const own = reference?.data.items.find((x) => x.id === line.itemId) ?? command.items?.[i];
      const amount = str(line.qty);
      const qty = amount ? (own ? formatQtyUnit(amount, own.unit, locale) : formatQty(amount, locale)) : null;
      const price = str(line.unitPrice);
      const expiry = str(line.expiryDate);
      return {
        name: own ? isolatedItemName(own, locale) : t('offline:sync.unknownItem'),
        unit: own?.unit ?? null,
        qty,
        detail: [
          qty,
          price && t('offline:sync.facts.other', { label: t('movements:entry.price', { currency }), value: price }),
          expiry && t('offline:sync.facts.other', { label: t('movements:entry.expiry'), value: expiry }),
        ].filter(Boolean).join(itemSeparator(locale)),
      };
    });
    const item = reference?.data.items.find((i) => i.id === p.itemId) ?? command.item;
    const project = reference?.data.projects.find((x) => x.id === p.projectId);
    const qtyNumber = str(p.qty);
    const unit = item?.unit ?? null;
    const shownType = singleType ?? command.type;
    const typeLabel = ENTRY_TYPES.has(shownType) ? t(`movements:types.${shownType}`) : command.type;
    const reasonKey = str(p.returnReason);
    const entryReason = reasonKey
      ? [t(`movements:entry.returnReasons.${reasonKey}`, { defaultValue: reasonKey }), str(p.returnNote)].filter(Boolean).join(' — ')
      : str(p.reason);
    const extra: [string, string][] = [];
    if (p.direction === 'IN' || p.direction === 'OUT') extra.push([t('movements:entry.direction'), t(`movements:entry.directions.${p.direction}`)]);
    const unitPrice = str(p.unitPrice);
    if (unitPrice) extra.push([t('movements:entry.price', { currency }), unitPrice]);
    const unitCost = str(p.unitCost);
    if (unitCost) extra.push([t('movements:entry.cost', { currency }), unitCost]);
    const expiry = str(p.expiryDate);
    if (expiry) extra.push([t('movements:entry.expiry'), expiry]);
    for (const tag of ['block', 'floor', 'apartment', 'element', 'supervisor'] as const) {
      const value = str(p[tag]);
      if (value) extra.push([t(`movements:entry.tags.${tag}`), value]);
    }
    // Each line with its own figures: a stores manager records a refused entry from the copied text.
    for (const line of lines) extra.push([line.name, line.detail]);
    return {
      typeLabel,
      item: singleType ? t('offline:sync.items', { count: lines.length }) : item ? `${item.code} ${displayName(item, locale)}` : t('offline:sync.unknownItem'),
      itemParts: item ? [{ code: item.code, name: displayName(item, locale) }] : [],
      qty: qtyNumber ? (unit ? formatQtyUnit(qtyNumber, unit, locale) : formatQty(qtyNumber, locale)) : null,
      qtyNumber, unit,
      date,
      project: project?.name ?? t('offline:sync.unknownProject'),
      route: null,
      entryReason,
      lines,
      extra,
    };
  }, [t, timeZone, locale, sessionCurrency]);
}

function EntrySummary({ command, reference }: { command: Pick<OutboxCommand, 'type' | 'payload' | 'item' | 'items'>; reference: CachedReference | null }) {
  const { t, i18n } = useTranslation('offline');
  const facts = useEntryFacts()(command, reference);
  const route = facts.route
    ? isolateValues(t, 'sync.fromTo', { from: <bdi>{facts.route.from}</bdi>, to: <bdi>{facts.route.to}</bdi> })
    : <bdi>{facts.project}</bdi>;
  // Code and name are isolated apart: a Latin code first in one <bdi> would turn an Arabic name around.
  const item = facts.itemParts.length === 0 ? <bdi>{facts.item}</bdi> : facts.itemParts.map(({ code, name }, i) => (
    <Fragment key={i}>{i > 0 && itemSeparator(i18n.language as LocaleValue)}<bdi>{code}</bdi> <bdi>{name}</bdi></Fragment>
  ));
  return (
    <div className="space-y-0.5">
      <p className="font-semibold text-ink">{isolateValues(t, 'sync.facts.heading', { item }, { type: facts.typeLabel })}</p>
      {facts.lines.length > 0 && (
        <ul className="text-ink" data-testid="entry-lines">
          {facts.lines.map((line, i) => <li key={i}>{t('sync.facts.other', { label: line.name, value: line.qty ?? '' })}</li>)}
        </ul>
      )}
      <p className="text-ink-muted">
        {facts.qty && <><span>{isolateValues(t, 'sync.facts.qty', { value: <bdi>{facts.qty}</bdi> })}</span>{' · '}</>}
        {facts.date && <><span>{isolateValues(t, 'sync.facts.date', { value: <bdi dir="ltr" /* logical-css-ignore: a day is direction-fixed content */>{facts.date}</bdi> })}</span>{' · '}</>}
        <span>{isolateValues(t, 'sync.facts.project', { value: route })}</span>
      </p>
      {facts.entryReason && <p className="text-ink-muted">{isolateValues(t, 'sync.facts.entryReason', { value: <bdi>{facts.entryReason}</bdi> })}</p>}
    </div>
  );
}

// ---- one refused entry ----------------------------------------------------------------------------

const asString = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function IssueCard({ issue, reference, online }: { issue: SyncIssue; reference: CachedReference | null; online: boolean }) {
  const { t, i18n } = useTranslation(['offline', 'movements', 'common']);
  const { forCode, forError, referenceFor, showsAsInternal } = useErrorText();
  const api = useApi();
  const offlineCtx = useOffline();
  const locale = i18n.language as LocaleValue;
  const facts = useEntryFacts()(issue.command, reference);
  const timeZone = useCompanyTimeZone();
  const [confirming, setConfirming] = useState<'discard' | 'retry' | null>(null);
  const [busy, setBusy] = useState(false);
  // A second tap while a Retry or a request is in flight does nothing (state lags a fast double tap).
  const inFlight = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copied, setCopied] = useState<'done' | 'manual' | null>(null);
  const [approvalReason, setApprovalReason] = useState('');
  const [approvalReasonError, setApprovalReasonError] = useState(false);

  const code = issue.code;
  const details = issue.details ?? {};
  // Ruling F-3: an id the server already holds may be this very entry, recorded; it is retried only after
  // the user confirms, and never edited into a new one from here.
  const idConflict = code === ERROR_CODES.SYNC_ID_CONFLICT;
  const several = LINES_OF[issue.command.type] !== undefined;
  const isMovement = (several || ENTRY_TYPES.has(issue.command.type)) && !idConflict;
  // D-240: the whole entry is refused for one of its lines; the refusal says which.
  const refusedLine = several ? facts.lines[refusedLineOf(code, details) ?? -1] : undefined;
  const canRequestApproval = code === ERROR_CODES.PLAN_APPROVAL_REQUIRED && issue.command.type === SyncCommandType.ISSUE;
  const reasonText = refusedLine ? t('offline:sync.facts.other', { label: refusedLine.name, value: reasonFor() }) : reasonFor();

  /** The reason in words: the errors.json text, with the figures or guidance the code calls for (B6, B8). */
  function reasonFor(): string {
    if (code === ERROR_CODES.INSUFFICIENT_STOCK) {
      const available = asString(details.available);
      const requested = asString(details.requested);
      if (available !== null && requested !== null) {
        const unit = refusedLine?.unit ?? facts.unit;
        const withUnit = (qty: string) => (unit ? formatQtyUnit(qty, unit, locale) : formatQty(qty, locale));
        return t('offline:reasons.insufficient', {
          available: withUnit(available), requested: withUnit(requested),
        });
      }
      if (Array.isArray(details.addedAt)) return t('offline:reasons.insufficientLater', { date: facts.date ?? '' });
    }
    if (several && code === ERROR_CODES.PLAN_APPROVAL_REQUIRED) return `${forCode(code)} ${t('movements:entry.several.overPlan')}`;
    if (code === ERROR_CODES.BACKDATE_NOT_ALLOWED) return t('offline:reasons.BACKDATE_NOT_ALLOWED');
    if (code === ERROR_CODES.SYNC_WRONG_DEVICE) return t('offline:reasons.SYNC_WRONG_DEVICE');
    if (code === ERROR_CODES.SYNC_ID_CONFLICT) return t('offline:reasons.SYNC_ID_CONFLICT');
    if (code === ERROR_CODES.SYNC_STUCK) {
      const last = (details.lastError ?? {}) as { code?: unknown; requestId?: unknown };
      const lastCode = typeof last.code === 'string' ? last.code : ERROR_CODES.INTERNAL;
      // M15 (C9): an INTERNAL failure says its reference; an issue stored before M15 has no requestId and renders as before.
      const reason = typeof last.requestId === 'string' && showsAsInternal(lastCode)
        ? `${forCode(lastCode)} ${referenceFor(last.requestId)}`
        : forCode(lastCode);
      return t('offline:reasons.SYNC_STUCK', { reason });
    }
    return forCode(code);
  }

  // A VALIDATION_FAILED refusal names its fields; the entry form's words for them are reused.
  const sourceId = (issue.command.payload as { sourceMovementId?: unknown } | null)?.sourceMovementId;
  const refused = returnDateErrors(movementFieldErrors(issue.fields ?? []), issue.command.type, sourceId, facts.date ?? '9999', dayInZone(issue.command.createdAt, timeZone));
  const fieldTexts = several ? severalTexts() : Object.keys(refused).map((key) => t(`movements:entry.errors.${key}`));
  // A refused custom field is named by its label where this phone knows it; a field it has never read, by its key.
  const customTexts = customFieldIssuesIn(code, details).map(({ key, reason }) => {
    const def = reference?.data.customFields.find((d) => d.entity === CustomFieldEntity.MOVEMENT && d.key === key);
    return { key, label: def ? fieldLabel(def, locale) : key, text: customFieldReasonText(i18n, reason) };
  });
  const overPlanLines = canRequestApproval && Array.isArray(details.lines) ? (details.lines as OverPlanLine[]) : [];

  /** The same for several items: a line's problem is said with its item. */
  function severalTexts(): string[] {
    const found = severalFieldErrors(issue.fields ?? []);
    return [
      ...Object.keys(found.shared).map((key) => t(`movements:entry.errors.${key}`)),
      ...Object.entries(found.lines).flatMap(([i, line]) => Object.keys(line).map((key) => t('offline:sync.facts.other', {
        label: facts.lines[Number(i)]?.name ?? t('offline:sync.unknownItem'),
        value: t(key === 'duplicate' ? 'movements:entry.several.duplicate' : `movements:entry.errors.${key}`),
      }))),
    ];
  }

  async function retry() {
    setConfirming(null);
    if (!offlineCtx || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await offlineCtx.retryIssue(issue.id);
    } catch (error) {
      setFailure(forError(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function discard() {
    setConfirming(null);
    if (!offlineCtx) return;
    try {
      await offlineCtx.discardIssue(issue.id);
    } catch (error) {
      setFailure(forError(error));
    }
  }

  /** D-026 as online: the refused issue body, unchanged, filed as an ISSUE edit request; the issue goes once it is filed. */
  async function requestApproval() {
    if (!isValidReason(approvalReason)) {
      setApprovalReasonError(true);
      return;
    }
    setApprovalReasonError(false);
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await api.createEditRequest({ kind: 'ISSUE', reason: approvalReason.trim(), proposed: issue.command.payload as IssueBody });
      await offlineCtx?.discardIssue(issue.id);
    } catch (error) {
      setFailure(forError(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const summary = [
    t('offline:sync.facts.type', { value: facts.typeLabel }),
    t('offline:sync.facts.item', { value: facts.item }),
    ...(facts.qty ? [t('offline:sync.facts.qty', { value: facts.qty })] : []),
    ...(facts.date ? [t('offline:sync.facts.date', { value: facts.date })] : []),
    t('offline:sync.facts.project', { value: facts.project }),
    ...facts.extra.map(([label, value]) => t('offline:sync.facts.other', { label, value })),
    ...(facts.entryReason ? [t('offline:sync.facts.entryReason', { value: facts.entryReason })] : []),
    t('offline:sync.facts.refusedBecause', { value: reasonText }),
  ].join('\n');

  /** B6 "Copy details": the summary on the clipboard; without a clipboard, shown for the user to copy by hand. */
  async function copyDetails() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(summary);
      setCopied('done');
    } catch {
      setCopied('manual');
    }
  }

  return (
    <article aria-label={facts.typeLabel} className="space-y-3 rounded-control border border-warning-700/40 bg-warning-50 p-3 text-sm" data-testid="sync-issue">
      <EntrySummary command={issue.command} reference={reference} />
      <div className="space-y-1 text-warning-700">
        <p className="font-semibold">{reasonText}</p>
        {fieldTexts.length > 0 && (
          <ul className="list-disc ps-5">{fieldTexts.map((text) => <li key={text}>{text}</li>)}</ul>
        )}
        {customTexts.length > 0 && (
          <ul className="list-disc ps-5">{customTexts.map(({ key, label, text }) => <li key={key}><bdi>{t('common:table.cellLabel', { label })}</bdi> {text}</li>)}</ul>
        )}
        {overPlanLines.length > 0 && (
          <ul className="list-disc ps-5" data-testid="over-plan-lines">
            {overPlanLines.map((line) => (
              <li key={line.planLineId}>
                {t('movements:entry.overPlan.line', {
                  planned: formatQty(line.planned, locale), actual: formatQty(line.actual, locale), requested: formatQty(line.requested, locale),
                })}
              </li>
            ))}
          </ul>
        )}
      </div>
      {failure && <Alert>{failure}</Alert>}

      {canRequestApproval && (
        <div className="space-y-2">
          <Field id={`approval-reason-${issue.id}`} label={t('movements:entry.overPlan.reason')} error={approvalReasonError ? t('movements:entry.errors.changeReason') : undefined}>
            <Input className="min-h-11" value={approvalReason} onChange={(event) => { setApprovalReason(event.target.value); setApprovalReasonError(false); }} />
          </Field>
          {!online && <p className="text-xs text-ink-muted">{t('offline:sync.approvalNeedsConnection')}</p>}
          <Button className="min-h-11" loading={busy} disabled={!online} onClick={() => void requestApproval()}>
            {t('movements:entry.overPlan.request')}
          </Button>
        </div>
      )}

      {copied === 'done' && <p role="status" className="text-success-700">{t('offline:sync.copied')}</p>}
      {copied === 'manual' && (
        <div className="space-y-1.5">
          <label htmlFor={`copy-${issue.id}`} className="block text-sm font-semibold text-ink">{t('offline:sync.copyManual')}</label>
          <textarea
            id={`copy-${issue.id}`}
            readOnly
            dir="auto"
            rows={7}
            value={summary}
            onFocus={(event) => event.currentTarget.select()}
            className={`min-h-12 w-full ${CONTROL}`}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" className="min-h-11" loading={busy} onClick={() => (idConflict ? setConfirming('retry') : void retry())}>
          {t('offline:sync.retry')}
        </Button>
        {isMovement && busy && (
          <span aria-disabled="true" className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-ink-subtle">{t('offline:sync.editRetry')}</span>
        )}
        {isMovement && !busy && (
          <Link to={`/movements/${several ? 'several' : 'new'}?retry=${encodeURIComponent(issue.id)}`} className="inline-flex min-h-11 items-center px-3 text-sm font-semibold text-brand-700 underline">
            {t('offline:sync.editRetry')}
          </Link>
        )}
        {code === ERROR_CODES.BACKDATE_NOT_ALLOWED && (
          <Button variant="ghost" className="min-h-11" onClick={() => void copyDetails()}>{t('offline:sync.copy')}</Button>
        )}
        <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => setConfirming('discard')}>{t('offline:sync.discard')}</Button>
      </div>

      {confirming === 'discard' && (
        <ConfirmDialog
          id={`discard-${issue.id}`}
          title={t('offline:sync.discardTitle')}
          body={t('offline:sync.discardBody')}
          confirm={t('offline:sync.discardConfirm')}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void discard()}
        />
      )}
      {confirming === 'retry' && (
        <ConfirmDialog
          id={`retry-${issue.id}`}
          title={t('offline:sync.idConflictTitle')}
          body={t('offline:sync.idConflictBody')}
          confirm={t('offline:sync.idConflictConfirm')}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void retry()}
        />
      )}
    </article>
  );
}
