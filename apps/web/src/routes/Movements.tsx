import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, CustomFieldEntity, MovementType, Role, type FieldDefinitionDto, type LocaleValue, type MovementTypeValue } from '@raseed/shared';
import { useApi, type ItemSummary, type MovementListRow, type Project } from '../api/queries';
import { useAuth, useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { useCustomFieldDefinitions } from '../components/CustomFieldInputs';
import { displayName } from '../components/itemName';
import { ItemPicker } from '../components/ItemPicker';
import { MovementListTable } from '../components/MovementListTable';
import { usePersistedFilters } from '../components/usePersistedFilters';
import { WriteLink } from '../components/WriteLink';
import { Alert } from '../components/ui/Alert';
import { Button, buttonLinkClass } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DateRangeFields, periodChipText } from '../components/ui/DateRangeFields';
import { EmptyState } from '../components/ui/EmptyState';
import { FilterChips, type FilterChip } from '../components/ui/FilterChips';
import { LoadingStatus } from '../components/ui/LoadingStatus';
import { Page } from '../components/ui/Page';
import { PageHeader } from '../components/ui/PageHeader';
import { RetryButton } from '../components/ui/RetryButton';
import { SelectField } from '../components/ui/SelectField';

/** The filters the address carries and the device remembers per user; the period is in the address alone. */
const PERSISTED = ['projectId', 'type', 'itemId'] as const;
const PERIOD = ['from', 'to'] as const;
const TYPES = Object.values(MovementType) as MovementTypeValue[];
/** One array for every render while the fields load: the table's rows are remembered by it. */
const NO_FIELDS: readonly FieldDefinitionDto[] = [];

/**
 * Every movement, newest first (M38, D-241), for every role: a storekeeper or an accountant reads their own project, which
 * the API decides. Nothing is done to a row here; it opens its item's card, where its buttons are.
 */
export function Movements() {
  const { t, i18n } = useTranslation(['movements', 'common']);
  const { t: tc } = useTranslation('common');
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { session } = useAuth();
  const timeZone = useCompanyTimeZone();
  const { forError } = useErrorText();
  const definitions = useCustomFieldDefinitions(CustomFieldEntity.MOVEMENT) ?? NO_FIELDS;
  const role = session?.user.role;
  const companyWide = role !== undefined && (COMPANY_WIDE_ROLES as readonly string[]).includes(role);
  const records = role === Role.STOREKEEPER || role === Role.STORES_MANAGER;

  const persisted = usePersistedFilters('movements', PERSISTED);
  const [params, setParams] = useSearchParams();
  const projectId = companyWide ? (persisted.values.projectId ?? '') : '';
  // A type this build does not know is ignored, as an unknown status is on the transfer list.
  const type = TYPES.find((known) => known === persisted.values.type);
  const itemId = persisted.values.itemId ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const setRange = (range: { from: string; to: string }) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const key of PERIOD) {
        if (range[key]) next.set(key, range[key]);
        else next.delete(key);
      }
      return next;
    }, { replace: true });

  const [projects, setProjects] = useState<Project[]>([]);
  const [item, setItem] = useState<ItemSummary | null>(null);
  const [rows, setRows] = useState<MovementListRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    if (!companyWide) return;
    api.listProjects().then((r) => setProjects(r.projects), () => undefined);
  }, [api, companyWide]);

  // The address and the device hold the item's id alone; its name is read for the picker and the chip.
  const selected = item !== null && item.id === itemId ? item : null;
  const nameless = itemId !== '' && selected === null;
  useEffect(() => {
    if (!nameless) return undefined;
    let live = true;
    // An id that is no item of this company's is the list's own refusal to report, below.
    api.getItem(itemId).then((found) => { if (live) setItem(found); }, () => undefined);
    return () => { live = false; };
  }, [api, itemId, nameless]);

  // Latest wins: an answer for filters the reader has changed must not replace, or be added to, the list.
  const latest = useRef(0);
  const load = useCallback(async (after?: string) => {
    const ticket = ++latest.current;
    try {
      const page = await api.listMovements({ projectId, type, itemId, from, to, cursor: after });
      if (ticket !== latest.current) return;
      setRows((current) => (after && current ? [...current, ...page.rows] : page.rows));
      setCursor(page.nextCursor);
      setError(null);
    } catch (failure) {
      if (ticket === latest.current) setError(forError(failure));
    }
  }, [api, forError, projectId, type, itemId, from, to]);

  useEffect(() => {
    // The project filter depends on the role, so nothing is asked for before the session is known.
    if (role === undefined) return;
    setRows(null);
    setCursor(null);
    setError(null);
    void load();
  }, [load, role]);

  // The first page is in flight (an error ends it too).
  const loading = rows === null && error === null;

  const chips: FilterChip[] = [];
  if (projectId !== '') {
    chips.push({ key: 'project', label: t('card.project'), value: projects.find((p) => p.id === projectId)?.name ?? projectId, onRemove: () => persisted.set('projectId', null) });
  }
  if (type) chips.push({ key: 'type', label: t('card.type'), value: t(`types.${type}`), onRemove: () => persisted.set('type', null) });
  if (itemId !== '') {
    chips.push({ key: 'item', label: t('list.item'), value: selected ? displayName(selected, locale) : itemId, onRemove: () => persisted.set('itemId', null) });
  }
  const period = periodChipText(tc, from, to);
  if (period !== null) chips.push({ key: 'period', label: tc('range.label'), value: period, onRemove: () => setRange({ from: '', to: '' }) });

  return (
    <AppShell>
      <Page width="data" busy={loading}>
        <PageHeader title={tc('nav.allMovements')} />

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {companyWide && (
            <SelectField id="movements-project" label={t('card.project')} className="min-h-11" value={projectId} onChange={(event) => persisted.set('projectId', event.target.value || null)}>
              <option value="">{t('card.allProjects')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </SelectField>
          )}
          <SelectField id="movements-type" label={t('card.type')} className="min-h-11" value={type ?? ''} onChange={(event) => persisted.set('type', event.target.value || null)}>
            <option value="">{t('list.allTypes')}</option>
            {TYPES.map((known) => <option key={known} value={known}>{t(`types.${known}`)}</option>)}
          </SelectField>
          <DateRangeFields idPrefix="movements" allowAll from={from} to={to} onChange={setRange} fromLabel={t('card.from')} toLabel={t('card.to')} />
        </div>
        <div className="max-w-xl">
          <ItemPicker
            inputId="movements-item"
            selected={selected}
            onSelect={(picked) => { setItem(picked); persisted.set('itemId', picked.id); }}
            onClear={() => persisted.set('itemId', null)}
            projectId={(companyWide ? projectId : session?.user.homeProjectId) || undefined}
          />
        </div>

        <FilterChips
          label={tc('filters.label')}
          chips={chips}
          emptyFocusId="movements-type"
          onClearAll={() => persisted.setMany({ projectId: null, type: null, itemId: null }, { drop: PERIOD })}
        />

        {error && (
          <div className="space-y-2">
            <Alert>{error}</Alert>
            <RetryButton className="min-h-11" onRetry={() => load(rows && cursor ? cursor : undefined)} />
          </div>
        )}
        {loading && <LoadingStatus />}
        {rows && rows.length === 0 && (
          <Card>
            {chips.length > 0 ? <EmptyState title={t('list.noMatch')} /> : (
              <EmptyState
                title={t('list.empty')}
                body={t('list.emptyBody')}
                action={records && <WriteLink to="/movements/new" className={buttonLinkClass('primary')}>{tc('nav.movements')}</WriteLink>}
              />
            )}
          </Card>
        )}
        {rows && rows.length > 0 && <MovementListTable rows={rows} timeZone={timeZone} definitions={definitions} projects={companyWide && projectId === ''} />}
        {cursor && (
          <Button
            variant="secondary"
            className="min-h-11"
            loading={more}
            onClick={() => { setMore(true); void load(cursor).finally(() => setMore(false)); }}
          >
            {t('card.loadMore')}
          </Button>
        )}
      </Page>
    </AppShell>
  );
}
