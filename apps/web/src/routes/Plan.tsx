import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { createPlanLineSchema, formatPercent, formatQty, formatQtyUnit, Role, updatePlanLineSchema, type LocaleValue } from '@raseed/shared';
import { useApi, type Item, type PlanVsActualRow, type Project, type ProjectLists } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { displayName } from '../components/itemName';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { ItemPicker } from '../components/ItemPicker';
import { IssueFields, NO_TAGS, type TagField, type Tags } from '../components/movement-fields/IssueFields';
import { Alert } from '../components/ui/Alert';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { westernDigits } from '../components/westernDigits';
import { Page } from '../components/ui/Page';

const PLAN_TAGS: readonly TagField[] = ['block', 'element'];
const EMPTY_LISTS: ProjectLists = { BLOCK: [], FLOOR: [], ELEMENT: [] };

/** One row's controls for a stores manager: change the planned quantity, or delete the line. */
function LineActions({ row, onChanged }: { row: PlanVsActualRow; onChanged: () => Promise<void> }) {
  const { t, i18n } = useTranslation('plan');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [qty, setQty] = useState(row.planned);
  const [qtyError, setQtyError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      await action();
      await onChanged();
      // The row keeps its key across the reload, so this same instance must leave edit mode itself.
      setEditing(false);
      setConfirming(false);
      setBusy(false);
      return true;
    } catch (failure) {
      setError(forError(failure));
      setBusy(false);
      return false;
    }
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = updatePlanLineSchema.safeParse({ plannedQty: westernDigits(qty).trim() });
    if (!parsed.success) {
      setQtyError(forIssues(parsed.error.issues).plannedQty);
      return;
    }
    setQtyError(undefined);
    // On success the table reloads with the server's figures and this row leaves edit mode.
    await run(() => api.updatePlanLine(row.planLineId, parsed.data));
  }

  if (editing) {
    return (
      <form onSubmit={(event) => void onSave(event)} noValidate className="flex flex-wrap items-start gap-2">
        {error && <Alert>{error}</Alert>}
        <div className="w-28">
          <Field id={`planned-${row.planLineId}`} label={t('planned')} error={qtyError}>
            <Input ltr className="min-h-11" inputMode="decimal" value={qty} onChange={(event) => setQty(westernDigits(event.target.value))} />
          </Field>
        </div>
        <Button type="submit" writes loading={busy} className="mt-7 min-h-11">{t('save')}</Button>
        <Button variant="ghost" disabled={busy} className="mt-7 min-h-11" onClick={() => { setEditing(false); setQty(row.planned); setQtyError(undefined); setError(null); }}>
          {t('cancel')}
        </Button>
      </form>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {error && <Alert>{error}</Alert>}
      <Button variant="ghost" writes className="min-h-11" onClick={() => setEditing(true)}>{t('edit')}</Button>
      {confirming ? (
        <>
          <p className="basis-full text-sm text-ink-muted">{t('deleteQuestion', { qty: formatQtyUnit(row.planned, row.item.unit, locale) })}</p>
          <Button writes className="min-h-11" loading={busy} onClick={() => void run(() => api.deletePlanLine(row.planLineId))}>{t('confirmDelete')}</Button>
          <Button variant="ghost" disabled={busy} className="min-h-11" onClick={() => setConfirming(false)}>{t('cancel')}</Button>
        </>
      ) : (
        <Button variant="ghost" writes className="min-h-11" onClick={() => setConfirming(true)}>{t('delete')}</Button>
      )}
    </div>
  );
}

/** The stores manager's form for a new plan line: an item, optionally a block and element, and the planned quantity. */
function AddLine({ projectId, onAdded }: { projectId: string; onAdded: () => Promise<void> }) {
  const { t } = useTranslation('plan');
  const api = useApi();
  const { forError, forIssues } = useErrorText();
  const [item, setItem] = useState<Item | null>(null);
  const [tags, setTags] = useState<Tags>(NO_TAGS);
  const [qty, setQty] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The lists read for one project: a different project's lists are never offered for this one.
  const [listed, setListed] = useState<{ projectId: string; lists: ProjectLists } | null>(null);

  // The same lists the issue form offers (D-025). A failed read leaves block and element free text:
  // the server's tag check is the one that constrains them.
  useEffect(() => {
    let live = true;
    api.getProjectLists(projectId).then(
      (lists) => { if (live) setListed({ projectId, lists }); },
      () => { if (live) setListed({ projectId, lists: EMPTY_LISTS }); },
    );
    return () => { live = false; };
  }, [api, projectId]);
  const lists = listed?.projectId === projectId ? listed.lists : null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const block = tags.block.trim();
    const element = tags.element.trim();
    const parsed = createPlanLineSchema.safeParse({
      projectId,
      itemId: item?.id ?? '',
      ...(block ? { block } : {}),
      ...(element ? { element } : {}),
      plannedQty: westernDigits(qty).trim(),
    });
    if (!parsed.success) {
      setErrors(forIssues(parsed.error.issues));
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.createPlanLine(parsed.data);
      setItem(null);
      setTags(NO_TAGS);
      setQty('');
      await onAdded();
    } catch (failure) {
      setError(forError(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card title={t('addTitle')}>
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-4">
        {error && <Alert>{error}</Alert>}
        <ItemPicker selected={item} onSelect={setItem} onClear={() => setItem(null)} error={errors.itemId} required />
        {lists && (
          <IssueFields
            fields={PLAN_TAGS}
            lists={lists}
            tags={tags}
            onChange={(field, value) => setTags((current) => ({ ...current, [field]: value }))}
            refused={{}}
          />
        )}
        <p className="text-xs text-ink-muted">{t('tagsHint')}</p>
        <Field id="plan-qty" label={t('planned')} error={errors.plannedQty} required>
          <Input ltr className="min-h-11" inputMode="decimal" value={qty} onChange={(event) => setQty(westernDigits(event.target.value))} />
        </Field>
        <Button type="submit" writes loading={saving} className="min-h-11">{t('add')}</Button>
      </form>
    </Card>
  );
}

/**
 * Plan vs actual (HANDOVER 7.6, D-026). Every figure is the server's and shown as given: planned,
 * issued, returned, actual, remaining and the percentage used are never recomputed here, so the screen
 * cannot disagree with the alert or the over-plan check. A line past its plan is red. Every role reads;
 * the stores manager alone adds, edits and deletes lines (the API refuses anyone else).
 */
export function Plan() {
  const { t, i18n } = useTranslation(['plan', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const canEdit = session?.user.role === Role.STORES_MANAGER;
  const [projects, setProjects] = useState<Project[] | null>(null);
  // ?projectId= (a plan alert links here) preselects that project, once the list shows it is the caller's.
  const [searchParams] = useSearchParams();
  const requestedProjectId = searchParams.get('projectId');
  const homeProjectId = session?.user.homeProjectId ?? null;
  // The plan is asked for at once, from the id the list is expected to confirm (M22 Task 7): the list and the plan are
  // independent reads. An id the list does not hold is replaced by today's default when the list arrives.
  const [projectId, setProjectId] = useState(() => requestedProjectId ?? homeProjectId ?? '');
  const [loaded, setLoaded] = useState<{ projectId: string; rows: PlanVsActualRow[] } | null>(null);
  // The list's own failure, and the plan read's failure with the project it belongs to: a provisional id's failure is
  // not shown until the list confirms the id (a stale ?projectId= must not raise an alert the fallback answers).
  const [listError, setListError] = useState<string | null>(null);
  const [planError, setPlanError] = useState<{ projectId: string; message: string } | null>(null);

  // Set once the user picks a project themselves: from then on no default may change the selection.
  const userChose = useRef(false);
  const signedIn = session !== null;
  // The session may arrive after the first render (the boot-time restore): seed then, never over a choice.
  useEffect(() => {
    if (!signedIn) return;
    setProjectId((current) => (userChose.current || current !== '' ? current : (requestedProjectId ?? homeProjectId ?? '')));
  }, [signedIn, requestedProjectId, homeProjectId]);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    api.listProjects().then(
      ({ projects: list }) => {
        if (!live) return;
        setProjects(list);
        // A seeded id the list does not hold is no choice at all: it falls to the default below, as if never seeded.
        const held = (id: string) => list.some((p) => p.id === id);
        const keep = (current: string) => userChose.current || (current !== '' && held(current));
        if (requestedProjectId && held(requestedProjectId)) setProjectId(requestedProjectId);
        // The user's home project, when the list holds it; a scoped role has one project and need not pick it.
        // A default never replaces a choice: this effect re-runs when its dependencies change (the translator, the
        // session), possibly after the user picked a project.
        else if (homeProjectId && held(homeProjectId)) setProjectId((current) => (keep(current) ? current : homeProjectId));
        else if (list.length === 1) setProjectId((current) => (keep(current) ? current : list[0]!.id));
        else setProjectId((current) => (keep(current) ? current : ''));
      },
      (failure) => { if (live) setListError(forError(failure)); },
    );
    return () => { live = false; };
  }, [api, forError, signedIn, requestedProjectId, homeProjectId]);

  // Which read may still write to state: a slow answer for project A must not replace project B's.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const run = ++latest.current;
    if (!projectId) {
      setLoaded(null);
      return;
    }
    try {
      const result = await api.planVsActual(projectId);
      if (run !== latest.current) return;
      setLoaded({ projectId, rows: result.rows });
      setPlanError(null);
    } catch (failure) {
      if (run !== latest.current) return;
      setLoaded(null);
      setPlanError({ projectId, message: forError(failure) });
    }
  }, [api, forError, projectId]);
  useEffect(() => { void load(); }, [load]);

  if (!session) return null;
  // Rows count only for the project now chosen: a seeded project the list replaced leaves none behind.
  const rows = loaded && loaded.projectId === projectId ? loaded.rows : null;
  const confirmedProject = projects?.some((p) => p.id === projectId) ?? false;
  // The first fetch is in flight: the list says so, and its region is busy (an error ends it too).
  // Rows are asked for only once a project is chosen; with none chosen nothing is in flight.
  const confirmedPlanError = planError && projects?.some((p) => p.id === planError.projectId) ? planError.message : null;
  const loadError = listError ?? confirmedPlanError;
  const loading = loadError === null && (projects === null || (projectId !== '' && rows === null));

  return (
    <AppShell>
      <Page width="data" busy={loading}>
        <PageHeader title={t('plan:title')} subtitle={t('plan:intro')} />
        {canEdit && <ReadOnlyReason />}

        {projects && projects.length === 0 && (
          <Card>
            {/* Only management adds projects (Projects.tsx canAdd). */}
            <EmptyState
              title={t('plan:noProjects')}
              body={t(session.user.role === Role.MANAGEMENT ? 'plan:noProjectsNext' : 'plan:noProjectsAsk')}
              action={session.user.role === Role.MANAGEMENT && (
                <Link to="/settings/projects" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand-700 underline hover:text-brand-800">{t('plan:addProject')}</Link>
              )}
            />
          </Card>
        )}
        {projects && projects.length > 1 && (
          <SelectField id="plan-project" label={t('plan:project')} className="min-h-11" value={projectId} onChange={(event) => {
            userChose.current = true;
            // Re-picking the project already shown changes nothing, so no read would follow a cleared table.
            if (event.target.value === projectId) return;
            setLoaded(null);
            setPlanError(null);
            setProjectId(event.target.value);
          }}>
            <option value="">{t('plan:projectPlaceholder')}</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </SelectField>
        )}

        {projects && projects.length > 1 && projectId === '' && !loadError && (
          <Card><EmptyState title={t('plan:pickTitle')} body={t('plan:pickBody')} /></Card>
        )}

        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}

        {loading && <LoadingStatus />}
        {/* A stores manager's add-line form sits below the table, so the copy points there rather than repeating it. */}
        {/* With the project picker, not before it: rows that arrive first wait for the list so the page does not shift. */}
        {projects && rows && rows.length === 0 && <Card><EmptyState title={t('plan:empty')} body={t(canEdit ? 'plan:emptyNext' : 'plan:emptyAsk')} /></Card>}
        {projects && rows && rows.length > 0 && (
          <Card className="!p-0">
            <TableWrap label={t('plan:title')}>
              <table className={TABLE}>
                <caption className="sr-only">{t('plan:title')}</caption>
                <thead>
                  <tr>
                    <th scope="col" className={TH}>{t('plan:item')}</th>
                    <th scope="col" className={TH}>{t('plan:block')}</th>
                    <th scope="col" className={TH}>{t('plan:element')}</th>
                    <th scope="col" className={TH_NUM}>{t('plan:planned')}</th>
                    <th scope="col" className={TH_NUM}>{t('plan:issued')}</th>
                    <th scope="col" className={TH_NUM}>{t('plan:returned')}</th>
                    <th scope="col" className={TH_NUM}>{t('plan:actual')}</th>
                    <th scope="col" className={TH_NUM}>{t('plan:remaining')}</th>
                    <th scope="col" className={TH_NUM}>{t('plan:pctUsed')}</th>
                    {canEdit && <th scope="col" className={TH}><span className="sr-only">{t('plan:actions')}</span></th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr
                      key={row.planLineId}
                      data-testid="plan-row"
                      data-overrun={row.overrun ? 'true' : 'false'}
                      className={row.overrun ? 'bg-danger-50 font-semibold text-danger-700' : undefined}
                    >
                      <th scope="row" className={`${TD} text-start align-top font-medium`}>
                        <bdi className="font-mono">{row.item.code}</bdi> <bdi>{displayName(row.item, locale)}</bdi>
                        {row.overrun && <span className="ms-2"><Badge tone="danger">{t('plan:overrun')}</Badge></span>}
                      </th>
                      <td className={`${TD} align-top`}>{row.block ? <bdi>{row.block}</bdi> : t('plan:any')}</td>
                      <td className={`${TD} align-top`}>{row.element ? <bdi>{row.element}</bdi> : t('plan:any')}</td>
                      <td className={`${TD_NUM} align-top`}>{formatQtyUnit(row.planned, row.item.unit, locale)}</td>
                      <td className={`${TD_NUM} align-top`}>{formatQty(row.issued, locale)}</td>
                      <td className={`${TD_NUM} align-top`}>{formatQty(row.returned, locale)}</td>
                      <td className={`${TD_NUM} align-top`}>{formatQty(row.actual, locale)}</td>
                      <td className={`${TD_NUM} align-top`}>{formatQty(row.remaining, locale)}</td>
                      <td className={`${TD_NUM} align-top`}>{formatPercent(row.pctUsed, locale)}</td>
                      {canEdit && <td className={`${TD} align-top`}><LineActions row={row} onChanged={load} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        )}

        {canEdit && projectId && confirmedProject && <AddLine projectId={projectId} onAdded={load} />}
      </Page>
    </AppShell>
  );
}
