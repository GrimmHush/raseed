import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  CustomFieldEntity,
  ERROR_CODES,
  formatInt,
  IMPORT_TEMPLATES,
  ImportKind,
  ImportTooLargeReason,
  type CustomFieldEntityValue,
  type FieldDefinitionDto,
  type ImportJobDto,
  type ImportJobListItem,
  type ImportKindValue,
  type LocaleValue,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Project } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { ImportHistory } from '../components/imports/ImportHistory';
import { columnLabel, ImportPreview } from '../components/imports/ImportPreview';
import { useDownload } from '../components/useDownload';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { LoadingStatus } from '../components/ui/LoadingStatus';

/** Rows of history a page holds (the API's own default, D-129). */
const HISTORY_PAGE = 50;
const KINDS = Object.values(ImportKind) as ImportKindValue[];

/** The kinds whose files may carry company custom field columns (D-041). */
const CUSTOM_ENTITY: Partial<Record<ImportKindValue, CustomFieldEntityValue>> = {
  ITEMS: CustomFieldEntity.ITEM,
  MOVEMENTS: CustomFieldEntity.MOVEMENT,
};

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** The import centre (D-039): STORES_MANAGER only, guarded by the route and refused by the API for anyone else. */
export function Imports() {
  const { t, i18n } = useTranslation(['imports', 'common']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { forError } = useErrorText();
  const template = useDownload();

  const [kind, setKind] = useState<ImportKindValue>(ImportKind.ITEMS);
  const [projectId, setProjectId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [userNames, setUserNames] = useState<Map<string, string>>(new Map());
  const [history, setHistory] = useState<ImportJobListItem[]>([]);
  const [customByEntity, setCustomByEntity] = useState<Partial<Record<CustomFieldEntityValue, FieldDefinitionDto[]>>>({});
  const [job, setJob] = useState<ImportJobDto | null>(null);
  const [uploading, setUploading] = useState(false);
  const [formErrors, setFormErrors] = useState<string[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloading, setReloading] = useState(false);
  /** Until the first answer the list is not known to be empty, so it does not say "no imports yet". */
  const [historyRead, setHistoryRead] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Bumped on every upload or open, so re-opening the job on screen starts its preview afresh.
  const [opened, setOpened] = useState(0);
  const requested = useRef(new Set<CustomFieldEntityValue>());

  const needsProject = IMPORT_TEMPLATES[kind].needsProject;
  const activeProjects = useMemo(() => projects.filter((p) => p.status === 'ACTIVE'), [projects]);
  const projectNames = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);

  // The first page reloads after a commit or undo; "Load more" appends the next. Only the latest read may set state.
  const latestHistory = useRef(0);
  const loadHistory = useCallback(async () => {
    const mine = ++latestHistory.current;
    // A reload supersedes any "Load more" in flight, and no new one starts until the first page is back.
    setReloading(true);
    setLoadingMore(false);
    try {
      const page = await api.listImportPage({ limit: HISTORY_PAGE });
      if (mine !== latestHistory.current) return;
      setHistory(page.imports);
      setHistoryCursor(page.nextCursor);
      setHistoryError(null);
    } catch (failure) {
      if (mine !== latestHistory.current) return;
      setHistoryError(forError(failure));
    } finally {
      if (mine === latestHistory.current) {
        setReloading(false);
        setHistoryRead(true);
      }
    }
  }, [api, forError]);

  const loadMoreHistory = async () => {
    if (historyCursor === null || reloading) return;
    const mine = ++latestHistory.current;
    setLoadingMore(true);
    try {
      const page = await api.listImportPage({ limit: HISTORY_PAGE, cursor: historyCursor });
      if (mine !== latestHistory.current) return;
      setHistory((current) => [...current, ...page.imports]);
      setHistoryCursor(page.nextCursor);
      setHistoryError(null);
    } catch (failure) {
      if (mine !== latestHistory.current) return;
      setHistoryError(forError(failure));
    } finally {
      if (mine === latestHistory.current) setLoadingMore(false);
    }
  };

  useEffect(() => {
    void loadHistory();
    // Names for the picker and the history. A failed read leaves dashes, not a broken screen.
    void (async () => {
      try {
        setProjects((await api.listProjects()).projects);
      } catch { /* the picker stays empty; the upload then cannot be sent for a project kind */ }
    })();
    void (async () => {
      try {
        setUserNames(new Map((await api.listUsers()).users.map((u) => [u.id, u.name])));
      } catch { /* history shows a dash for who */ }
    })();
  }, [api, loadHistory]);

  // Custom field labels for the kind's columns, read once per entity.
  const entityFor = (k: ImportKindValue) => CUSTOM_ENTITY[k];
  const entity = entityFor(kind);
  const previewEntity = job ? entityFor(job.kind) : undefined;
  useEffect(() => {
    for (const e of [entity, previewEntity]) {
      if (!e || requested.current.has(e)) continue;
      requested.current.add(e);
      void (async () => {
        try {
          const defs = await api.listCustomFields(e);
          setCustomByEntity((current) => ({ ...current, [e]: defs }));
        } catch { /* labels fall back to the column key */ }
      })();
    }
  }, [api, entity, previewEntity]);

  const customFor = (k: ImportKindValue) => {
    const e = entityFor(k);
    return (e && customByEntity[e]) || [];
  };

  const chooseKind = (next: ImportKindValue) => {
    setKind(next);
    setFormErrors([]);
    template.clear();
  };

  /** File-level refusals as form errors: the template mismatch and the row cap name what they found. */
  const uploadErrors = (failure: unknown, submitted: ImportKindValue): string[] => {
    if (failure instanceof ApiError && failure.code === ERROR_CODES.IMPORT_TEMPLATE_MISMATCH) {
      // M17 (audit 11k): a template of another version names both versions; the columns are not judged.
      const { version, expected } = failure.details ?? {};
      if (typeof version === 'string' && typeof expected === 'number') {
        return [t('form.version', { version, expected: formatInt(expected, locale) })];
      }
      const label = (key: string) => columnLabel(submitted, key, customFor(submitted), locale);
      const missing = stringList(failure.details?.missing).map(label);
      const duplicate = stringList(failure.details?.duplicate).map(label);
      const out = [
        ...(missing.length ? [t('form.missing', { columns: missing.join(locale === 'ar' ? '، ' : ', ') })] : []),
        ...(duplicate.length ? [t('form.duplicate', { columns: duplicate.join(locale === 'ar' ? '، ' : ', ') })] : []),
      ];
      return out.length ? out : [forError(failure)];
    }
    if (failure instanceof ApiError && failure.code === ERROR_CODES.IMPORT_TOO_LARGE) {
      const { rows, max, reason, columns } = failure.details ?? {};
      // M14-j (D-112): the zip-expansion and column caps name their reason; the row cap sends `{ rows, max }`.
      if (reason === ImportTooLargeReason.COLUMNS && typeof columns === 'number' && typeof max === 'number') {
        return [t('form.tooManyColumns', { columns: formatInt(columns, locale), max: formatInt(max, locale) })];
      }
      if (reason === ImportTooLargeReason.INFLATED_SIZE || reason === ImportTooLargeReason.COMPRESSION_RATIO || reason === ImportTooLargeReason.ZIP_ENTRIES) {
        return [t('form.tooMuchData')];
      }
      if (typeof rows === 'number' && typeof max === 'number') {
        return [t('form.tooManyRows', { rows: formatInt(rows, locale), max: formatInt(max, locale) })];
      }
    }
    return [forError(failure)];
  };

  const canUpload = file !== null && (!needsProject || projectId !== '') && !uploading;

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !canUpload) return;
    const submitted = kind;
    const form = new FormData();
    form.append('kind', submitted);
    if (needsProject) form.append('projectId', projectId);
    form.append('file', file);
    setUploading(true);
    setFormErrors([]);
    try {
      setJob(await api.uploadImport(form));
      setOpened((n) => n + 1);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      void loadHistory();
    } catch (failure) {
      setFormErrors(uploadErrors(failure, submitted));
    } finally {
      setUploading(false);
    }
  };

  const openJob = async (id: string) => {
    try {
      setJob(await api.getImport(id));
      setOpened((n) => n + 1);
      setHistoryError(null);
    } catch (failure) {
      setHistoryError(forError(failure));
    }
  };

  return (
    <AppShell>
      <Page width="data">
        <PageHeader
          title={t('title')}
          subtitle={t('intro')}
          actions={<Link to="/imports/guide" className="text-sm font-semibold text-brand-700 underline hover:text-brand-800">{t('guideLink')}</Link>}
        />

        <Card tour="add">
          <form onSubmit={(event) => void upload(event)} className="space-y-4" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField id="import-kind" label={t('kind')} className="min-h-11" value={kind} onChange={(event) => chooseKind(event.target.value as ImportKindValue)}>
                {KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
              </SelectField>
              {needsProject && (
                <SelectField id="import-project" label={t('project')} className="min-h-11" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                  <option value="">{t('chooseProject')}</option>
                  {activeProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </SelectField>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" className="min-h-11" loading={template.busy} onClick={() => void template.run(() => api.downloadImportTemplate(kind))}>
                {t('downloadTemplate')}
              </Button>
              {template.busy && <p role="status" className="text-sm text-ink-muted">{t('downloading')}</p>}
            </div>
            {template.error && <Alert>{template.error}</Alert>}

            <div className="space-y-1.5">
              <label htmlFor="import-file" className="block text-sm font-semibold text-ink">{t('file')}</label>
              <input
                ref={fileInput}
                id="import-file"
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="block w-full text-sm text-ink file:me-3 file:min-h-11 file:rounded-control file:border-0 file:bg-brand-50 file:px-4 file:font-semibold file:text-brand-700"
                onChange={(event) => { setFile(event.target.files?.[0] ?? null); setFormErrors([]); }}
              />
            </div>

            {formErrors.map((message) => <Alert key={message}>{message}</Alert>)}

            <ReadOnlyReason />
            <Button type="submit" writes className="min-h-11" disabled={!canUpload} loading={uploading}>{t('upload')}</Button>
            {uploading && <p role="status" className="text-sm text-ink-muted">{t('uploading')}</p>}
          </form>
        </Card>

        {job && <ImportPreview key={`${job.id}:${opened}`} initial={job} customFields={customFor(job.kind)} onSettled={() => void loadHistory()} />}

        {historyError && <Alert>{historyError}</Alert>}
        {!historyRead && !historyError && <LoadingStatus rows={3} />}
        {(historyRead || historyError) && <ImportHistory items={history} projectNames={projectNames} userNames={userNames} onOpen={(id) => void openJob(id)} />}
        {historyCursor !== null && !reloading && (
          <Button variant="secondary" className="min-h-11" loading={loadingMore} onClick={() => void loadMoreHistory()}>{t('history.loadMore')}</Button>
        )}
      </Page>
    </AppShell>
  );
}
