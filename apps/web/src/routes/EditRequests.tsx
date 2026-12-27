import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { dayInZone, dec, EditRequestStatus, formatMoney, formatQty, formatQtyUnit, Role, type LocaleValue } from '@raseed/shared';
import { useApi, type EditRequestMovement, type EditRequestView, type ItemSummary } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RejectRequestDialog } from '../components/RejectRequestDialog';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { displayName } from '../components/itemName';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button, BACK_LINK } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { PageHeader } from '../components/ui/PageHeader';
import { TABLE, TD, TH } from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { EDIT_REQUESTS_CHANGED } from './editRequestsChanged';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';
import { LoadingStatus } from '../components/ui/LoadingStatus';

const DASH = '—';

/** The project a request is for, from the request itself (an ISSUE request has no movement to read it from). */
function ProjectLine({ request }: { request: EditRequestView }) {
  const { t } = useTranslation('movements');
  return (
    <p className="text-sm text-ink-muted" data-testid="edit-request-project">
      {t('editRequests.projectLabel')}: <bdi>{request.project.name}</bdi>
    </p>
  );
}


const same = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (a == null || b == null) return a == b;
  try {
    return dec(a).eq(dec(b));
  } catch {
    return a === b;
  }
};

interface Compared {
  field: 'qty' | 'unitPrice' | 'date' | 'direction' | 'supplier' | 'docNo';
  before: string;
  after: string;
  changed: boolean;
}

/** The fields a correction can change, original beside proposed. A field the proposal does not carry reads as a dash. */
function compare(
  movement: EditRequestMovement,
  proposed: Record<string, unknown>,
  locale: LocaleValue,
  dirText: (d: string) => string,
  timeZone: string,
): Compared[] {
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null);
  const money = (v: string | null) => (v === null ? DASH : formatMoney(v, locale));
  const proposedQty = str(proposed.qty);
  const proposedPrice = str(proposed.unitPrice);
  const proposedAt = str(proposed.occurredAt);
  const proposedDir = str(proposed.direction);
  const beforeDay = dayInZone(movement.occurredAt, timeZone);
  const afterDay = proposedAt && !Number.isNaN(new Date(proposedAt).getTime()) ? dayInZone(proposedAt, timeZone) : null;
  const rows: Compared[] = [
    { field: 'qty', before: formatQty(movement.qty, locale), after: proposedQty === null ? DASH : formatQty(proposedQty, locale), changed: !same(movement.qty, proposedQty) },
    { field: 'unitPrice', before: money(movement.unitPrice), after: money(proposedPrice), changed: !same(movement.unitPrice, proposedPrice) },
    { field: 'date', before: beforeDay, after: afterDay ?? DASH, changed: afterDay !== beforeDay },
  ];
  // Only an adjustment carries a direction of its own.
  if (proposedDir !== null) {
    rows.push({ field: 'direction', before: dirText(movement.direction), after: dirText(proposedDir), changed: proposedDir !== movement.direction });
  }
  // Who and which paper: only where one side has it.
  for (const field of ['supplier', 'docNo'] as const) {
    const before = movement[field] ?? null;
    const after = str(proposed[field]);
    if (before !== null || after !== null) rows.push({ field, before: before ?? DASH, after: after ?? DASH, changed: before !== after });
  }
  return rows;
}

function Comparison({ request, locale }: { request: EditRequestView; locale: LocaleValue }) {
  const { t } = useTranslation('movements');
  const { movement, proposed } = request;
  const timeZone = useCompanyTimeZone();
  // An ISSUE request proposes a new row: there is no original to compare against.
  if (!movement) return null;
  if (request.kind === 'VOID' || !proposed) return <p className="text-sm text-ink-muted">{t('editRequests.voidProposal')}</p>;
  const rows = compare(movement, proposed, locale, (d) => t(`editRequests.direction.${d}`, { defaultValue: d }), timeZone);
  const td = `${TD} text-start tabular-nums`;
  return (
    <TableWrap label={t('editRequests.comparison')}>
      <table className={TABLE}>
        <caption className="sr-only">{t('editRequests.comparison')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>{t('editRequests.field')}</th>
            <th scope="col" className={TH}>{t('editRequests.original')}</th>
            <th scope="col" className={TH}>{t('editRequests.proposed')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.field}>
              <th scope="row" className={`${td} font-medium`}>{t(`editRequests.fields.${r.field}`)}</th>
              <td className={td}><bdi>{r.before}</bdi></td>
              <td
                className={`${td} ${r.changed ? 'rounded bg-warning-50 font-semibold text-warning-700' : ''}`}
                data-field={r.field}
                data-changed={r.changed ? 'true' : 'false'}
              >
                <bdi>{r.after}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

const STATUS_TONE: Record<string, 'warning' | 'success' | 'danger' | 'neutral'> = {
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'neutral',
};

/**
 * An ISSUE request (D-026): an over-plan issue waiting for approval. It names no movement and `proposed`
 * carries only the item's id, so the item is read to show its code and name; until it arrives (or if
 * it cannot be read) the rest of the issue is still shown. The requester's reason is the point of the
 * request, so it is shown whole.
 */
const textOf = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** The item an ISSUE request proposes to issue: found, still loading, or `failed` (shown, and approval is held back). */
interface ProposedItem { itemId: string | null; item: ItemSummary | null; failed: boolean }

function useProposedItem(request: EditRequestView): ProposedItem {
  const api = useApi();
  const itemId = request.kind === 'ISSUE' ? textOf(request.proposed?.itemId) : null;
  const [state, setState] = useState<{ item: ItemSummary | null; failed: boolean }>({ item: null, failed: false });
  useEffect(() => {
    if (!itemId) return;
    let live = true;
    setState({ item: null, failed: false });
    api.getItem(itemId).then(
      (found) => { if (live) setState({ item: found, failed: false }); },
      () => { if (live) setState({ item: null, failed: true }); },
    );
    return () => { live = false; };
  }, [api, itemId]);
  return { itemId, ...state };
}

function ProposedIssueSummary({ request, locale, proposedItem }: { request: EditRequestView; locale: LocaleValue; proposedItem: ProposedItem }) {
  const { t } = useTranslation('movements');
  const timeZone = useCompanyTimeZone();
  const proposed = request.proposed ?? {};
  const text = textOf;
  const { item, failed, itemId } = proposedItem;
  const qty = text(proposed.qty);
  const at = text(proposed.occurredAt);
  const day = at && !Number.isNaN(new Date(at).getTime()) ? dayInZone(at, timeZone) : null;
  const tags = [text(proposed.block), text(proposed.element)].filter((v): v is string => v !== null);
  return (
    <div className="space-y-1">
      <p className="font-semibold text-ink">
        {t('editRequests.kindIssue')}
        {item && (
          <>
            {': '}<bdi className="font-mono">{item.code}</bdi> <bdi>{displayName(item, locale)}</bdi>
          </>
        )}
      </p>
      {failed && (
        <p role="alert" className="text-sm font-medium text-danger-700">
          {t('editRequests.itemUnavailable')} <bdi className="font-mono">{itemId}</bdi>
        </p>
      )}
      <ProjectLine request={request} />
      <p className="text-sm text-ink-muted">
        {qty === null ? DASH : item ? formatQtyUnit(qty, item.unit, locale) : formatQty(qty, locale)} · <bdi>{day ?? DASH}</bdi>
        {tags.map((tag) => (
          <span key={tag}> · <bdi>{tag}</bdi></span>
        ))}
      </p>
      <p className="text-sm text-ink-muted">{t('editRequests.reasonLabel')}: <bdi>{request.reason}</bdi></p>
    </div>
  );
}

function Summary({ request, locale, proposedItem }: { request: EditRequestView; locale: LocaleValue; proposedItem: ProposedItem }) {
  const { t } = useTranslation('movements');
  const { movement } = request;
  const timeZone = useCompanyTimeZone();
  if (!movement) return <ProposedIssueSummary request={request} locale={locale} proposedItem={proposedItem} />;
  return (
    <div className="space-y-1">
      <p className="font-semibold text-ink">
        <bdi className="font-mono">{movement.item.code}</bdi> <bdi>{displayName(movement.item, locale)}</bdi>
      </p>
      <ProjectLine request={request} />
      <p className="text-sm text-ink-muted">
        {t(`types.${movement.type}`)} · {formatQty(movement.qty, locale)} · <bdi>{dayInZone(movement.occurredAt, timeZone)}</bdi>
      </p>
      <p className="text-sm text-ink-muted">
        {t(request.kind === 'VOID' ? 'editRequests.kindVoid' : 'editRequests.kindCorrect')}
        {': '}<bdi>{request.reason}</bdi>
      </p>
    </div>
  );
}

const announce = () => window.dispatchEvent(new Event(EDIT_REQUESTS_CHANGED));

/** One request in the manager's queue: the comparison, an optional note, and the two decisions. */
function QueueItem({ request, locale, onDecided }: { request: EditRequestView; locale: LocaleValue; onDecided: (id: string) => void }) {
  const { t } = useTranslation(['movements', 'common']);
  const timeZone = useCompanyTimeZone();
  const api = useApi();
  const { forError } = useErrorText();
  const [note, setNote] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const proposedItem = useProposedItem(request);
  // A manager must see what is being issued before approving it; Reject stays open either way.
  const unidentified = request.kind === 'ISSUE' && !proposedItem.item;

  async function approve() {
    setFailure(null);
    setBusy(true);
    const body = note.trim() ? { note: note.trim() } : {};
    try {
      await api.approveEditRequest(request.id, body);
      onDecided(request.id);
    } catch (error) {
      // The request stays where it is: a refused approval changed nothing on the server either.
      setFailure(forError(error));
      setBusy(false);
    }
  }

  return (
    <li className="space-y-3 rounded-card bg-card p-5 shadow-card" data-testid="edit-request">
      <p className="text-xs text-ink-subtle">
        {t('movements:editRequests.requestedBy')} <bdi>{request.requestedBy.name}</bdi> · <bdi>{dayInZone(request.createdAt, timeZone)}</bdi>
      </p>
      <Summary request={request} locale={locale} proposedItem={proposedItem} />
      <Comparison request={request} locale={locale} />
      {failure && <Alert>{failure}</Alert>}
      <Field id={`note-${request.id}`} label={t('movements:editRequests.note')}>
        <Input className="min-h-11" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button writes className="min-h-11" loading={busy} disabled={busy || unidentified} onClick={() => void approve()}>
          {t('movements:editRequests.approve')}
        </Button>
        <Button variant="ghost" writes className="min-h-11" disabled={busy} onClick={() => setRejecting(true)}>
          {t('movements:editRequests.reject')}
        </Button>
      </div>
      {rejecting && (
        <RejectRequestDialog
          requestId={request.id}
          requesterName={request.requestedBy.name}
          initialReason={note}
          onClose={() => setRejecting(false)}
          onRejected={() => onDecided(request.id)}
        />
      )}
    </li>
  );
}

/** One of the storekeeper's own requests: its status, how it was decided, and Cancel while it is still pending. */
function OwnItem({ request, locale, onChanged }: { request: EditRequestView; locale: LocaleValue; onChanged: (next: EditRequestView) => void }) {
  const { t } = useTranslation(['movements', 'common']);
  const timeZone = useCompanyTimeZone();
  const api = useApi();
  const { forError } = useErrorText();
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // M22 Task 6 (D-190): Cancel asks first, saying what happens.
  const [confirming, setConfirming] = useState(false);
  const proposedItem = useProposedItem(request);

  async function cancel() {
    setFailure(null);
    setBusy(true);
    try {
      onChanged(await api.cancelEditRequest(request.id));
      setConfirming(false);
    } catch (error) {
      setFailure(forError(error));
      setBusy(false);
      setConfirming(false);
    }
  }

  return (
    <li className="space-y-2 rounded-card bg-card p-5 shadow-card" data-testid="edit-request">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex gap-1">
          <Badge tone={STATUS_TONE[request.status] ?? 'neutral'}>
            {t(`movements:editRequests.status.${request.status}`)}
          </Badge>
          {request.decisionNew && <Badge tone="info">{t('movements:editRequests.new')}</Badge>}
        </span>
        <span className="text-xs text-ink-subtle">{dayInZone(request.createdAt, timeZone)}</span>
      </div>
      <Summary request={request} locale={locale} proposedItem={proposedItem} />
      {/* What was asked for, beside what stood there: "Approved" alone did not say the new quantity (D-218). */}
      {request.kind === 'CORRECT' && <Comparison request={request} locale={locale} />}
      {request.decidedBy && (
        <p className="text-sm text-ink-muted">{t('movements:editRequests.decidedBy')}: <bdi>{request.decidedBy.name}</bdi></p>
      )}
      {request.decisionNote && (
        <p className="text-sm text-ink">
          {t(request.status === EditRequestStatus.REJECTED ? 'movements:editRequests.rejectedBecause' : 'movements:editRequests.decisionNote')}: <bdi>{request.decisionNote}</bdi>
        </p>
      )}
      {failure && <Alert>{failure}</Alert>}
      {request.status === EditRequestStatus.PENDING && (
        <Button variant="secondary" writes className="min-h-11" disabled={busy} onClick={() => setConfirming(true)}>
          {t('movements:editRequests.cancel')}
        </Button>
      )}
      {confirming && (
        <ConfirmDialog
          title={t('movements:editRequests.cancelConfirm.title')}
          body={t('movements:editRequests.cancelConfirm.body')}
          confirm={t('movements:editRequests.cancelConfirm.confirm')}
          dismiss={t('movements:editRequests.cancelConfirm.keep')}
          confirmVariant="danger"
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void cancel()}
        />
      )}
    </li>
  );
}

/**
 * Edit requests (section 7.4). The stores manager works the pending queue and decides; a storekeeper
 * sees their own requests and may withdraw one while it is pending. Which is shown follows the role,
 * and the API scopes the list the same way, so a hidden control is a courtesy, not the guarantee.
 */
export function EditRequests() {
  const { t, i18n } = useTranslation(['movements', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const isManager = session?.user.role === Role.STORES_MANAGER;
  const [items, setItems] = useState<EditRequestView[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const run = ++latest.current;
    setError(null);
    try {
      const page = await api.listEditRequests(isManager ? { status: EditRequestStatus.PENDING } : {});
      if (run !== latest.current) return;
      setItems(page.items);
      setCursor(page.nextCursor);
    } catch (failure) {
      if (run === latest.current) setError(forError(failure));
    }
  }, [api, forError, isManager]);
  useEffect(() => { if (session) void load(); }, [load, session]);

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api.listEditRequests({ ...(isManager ? { status: EditRequestStatus.PENDING } : {}), cursor });
      setItems((current) => [...(current ?? []), ...page.items]);
      setCursor(page.nextCursor);
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setLoadingMore(false);
    }
  }

  // Shown is seen (D-219): the notice and the alert go. A failure only leaves them for the next visit. The rows on
  // screen keep their mark until then, so the reader can tell which ones are new.
  const marked = useRef(new Set<string>());
  useEffect(() => {
    if (isManager) return;
    const fresh = (items ?? []).filter((r) => r.decisionNew && !marked.current.has(r.id)).map((r) => r.id);
    if (fresh.length === 0) return;
    fresh.forEach((id) => marked.current.add(id));
    api.markEditRequestsSeen(fresh).then(announce, () => undefined);
  }, [api, isManager, items]);

  return (
    <AppShell>
      <Page width="reading">
        {/* Reached from an alert or the menu: back is home, each role's own (D-100). */}
        <Link to="/" className={BACK_LINK}>
          {t('common:nav.backHome')}
        </Link>
        <PageHeader title={t('movements:editRequests.title')} subtitle={t(isManager ? 'movements:editRequests.managerHint' : 'movements:editRequests.ownHint')} />
        <ReadOnlyReason />
        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load()} />
          </div>
        )}
        {items === null && error === null && <LoadingStatus rows={3} />}
        {items && items.length === 0 && (
          <Card>
            {isManager ? (
              <EmptyState title={t('movements:editRequests.emptyQueue')} body={t('movements:editRequests.emptyQueueNext')} />
            ) : (
              // A change is asked for from the movement's row on its item card, so the catalog is the way there.
              <EmptyState
                title={t('movements:editRequests.emptyOwn')}
                body={t('movements:editRequests.emptyOwnNext')}
                action={<Link to="/items" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline hover:text-brand-800">{t('movements:editRequests.openCatalog')}</Link>}
              />
            )}
          </Card>
        )}
        {items && items.length > 0 && (
          <ul className="space-y-4">
            {items.map((request) =>
              isManager ? (
                <QueueItem
                  key={request.id}
                  request={request}
                  locale={locale}
                  onDecided={(id) => { setItems((current) => (current ?? []).filter((r) => r.id !== id)); announce(); }}
                />
              ) : (
                <OwnItem
                  key={request.id}
                  request={request}
                  locale={locale}
                  onChanged={(next) => { setItems((current) => (current ?? []).map((r) => (r.id === next.id ? next : r))); announce(); }}
                />
              ),
            )}
          </ul>
        )}
        {cursor && <Button variant="secondary" className="min-h-11" loading={loadingMore} onClick={() => void loadMore()}>{t('movements:card.loadMore')}</Button>}
      </Page>
    </AppShell>
  );
}
