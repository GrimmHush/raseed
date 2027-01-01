import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  dayInZone,
  ERROR_CODES,
  formatInt,
  formatQty,
  IMPORT_TEMPLATES,
  ImportIssueCode,
  ImportStatus,
  MOVEMENT_IMPORT_TYPE_LABELS,
  type FieldDefinitionDto,
  type ImportIssue,
  type ImportJobDto,
  type ImportKindValue,
  type LocaleValue,
  type MovementImportTypeValue,
} from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useAuth, useCompanyTimeZone } from '../../auth/AuthProvider';
import { useApi } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';
import { displayName } from '../itemName';
import { formatDayInWords } from '../relativeTime';
import { useDownload } from '../useDownload';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { TABLE, TD, TH } from '../ui/table';
import { TableWrap } from '../ui/TableWrap';
import { canUndoImport, ImportUndo } from './ImportUndo';

/**
 * A template column key in the reader's language: the template's label, else the company's custom
 * field label (either name when the reader's is blank), else the key itself.
 */
export function columnLabel(kind: ImportKindValue, key: string, customFields: readonly FieldDefinitionDto[], locale: LocaleValue): string {
  const column = IMPORT_TEMPLATES[kind].columns.find((c) => c.key === key);
  if (column) return locale === 'ar' ? column.labelAr : column.labelEn;
  const field = customFields.find((f) => f.key === key);
  if (field) return (locale === 'ar' ? field.labelAr || field.labelEn : field.labelEn || field.labelAr) || key;
  return key;
}

/** The summary keys the pipelines write, in the order they are shown. An unknown key is skipped, never printed raw. */
const SUMMARY_KEYS = ['items', 'categories', 'openingBalances', 'movements', 'pricePending', 'assets', 'planLines'] as const;

const isErrorFirst = (a: ImportIssue, b: ImportIssue) =>
  (a.severity === b.severity ? 0 : a.severity === 'ERROR' ? -1 : 1) || a.row - b.row;

// Private-use marks that cannot occur in a translation, a code or a figure.
const MARKS = { itemCode: '\uE001', balance: '\uE002', day: '\uE003' } as const;

/**
 * The negative-balance sentence with its item code, balance and day each isolated, so a leading
 * minus or a Latin code inside an Arabic sentence keeps its place: `-5` must not render as `5-`.
 */
function negativeSentence(t: TFunction, d: Record<string, unknown>, locale: LocaleValue): ReactNode {
  const parts: Record<string, ReactNode> = {
    [MARKS.itemCode]: <bdi>{typeof d.itemCode === 'string' ? d.itemCode : ''}</bdi>,
    [MARKS.balance]: (
      <bdi dir="ltr" /* logical-css-ignore: a signed figure is direction-fixed content */ data-testid="negative-balance">
        {formatQty(d.balance as string, locale)}
      </bdi>
    ),
    [MARKS.day]: <bdi dir="ltr" /* logical-css-ignore: a day is direction-fixed content */>{typeof d.day === 'string' ? d.day : ''}</bdi>,
  };
  const text = t('imports:details.negative', { ...MARKS });
  return text.split(/([\uE001-\uE003])/).map((piece, i) => <Fragment key={i}>{parts[piece] ?? piece}</Fragment>);
}

/** What `detailText` needs besides the issue: the reader's language, the job's columns and the company zone. */
interface DetailContext {
  locale: LocaleValue;
  column: (key: string) => string;
  timeZone: string;
}

/**
 * The details worth reading beside an issue's words; the shapes the API is known to send, nothing
 * else. The issue report says the same details (the API's `write-issues.ts`).
 */
function detailText(issue: ImportIssue, t: TFunction, { locale, column, timeZone }: DetailContext): ReactNode {
  const d = issue.detail ?? {};
  const list = (names: string[]) => names.join(locale === 'ar' ? '، ' : ', ');
  switch (issue.code) {
    case ImportIssueCode.NEGATIVE_BALANCE:
      return typeof d.balance === 'string' ? negativeSentence(t, d, locale) : null;
    case ImportIssueCode.DATE_MAY_BE_SWAPPED:
      // Ruling T8-b: both readings of an Excel date cell, neither chosen.
      return typeof d.asStored === 'string' && typeof d.ifSwapped === 'string'
        ? t('imports:details.swapped', { asStored: d.asStored, ifSwapped: d.ifSwapped })
        : null;
    case ImportIssueCode.DUPLICATE_IN_FILE:
    case ImportIssueCode.DUPLICATE_NAME:
      if (typeof d.firstRow === 'number') return t('imports:details.firstRow', { row: formatInt(d.firstRow, locale) });
      if (typeof d.itemCode === 'string') return t('imports:details.existingItem', { code: d.itemCode });
      if (d.existing === true) return t('imports:details.existingName');
      return null;
    case ImportIssueCode.CUSTOM_FIELD_INVALID:
      return typeof d.reason === 'string' ? t(`common:customFields.reason.${d.reason}`, { defaultValue: '' }) || null : null;
    case ImportIssueCode.INVALID_VALUE: {
      if (d.reason !== 'AMBIGUOUS_CATEGORY' || !Array.isArray(d.candidates)) return null;
      const names = list(
        (d.candidates as { nameEn?: string | null; nameAr?: string | null }[]).map((c) =>
          displayName({ nameEn: c.nameEn ?? null, nameAr: c.nameAr ?? null }, locale),
        ),
      );
      return t('imports:details.candidates', { names });
    }
    case ImportIssueCode.EXAMPLE_ROW_EDITED:
      return Array.isArray(d.columns) && d.columns.length > 0
        ? t('imports:details.exampleColumns', { columns: list((d.columns as unknown[]).map((k) => column(String(k)))) })
        : null;
    case ImportIssueCode.TAG_NOT_IN_LIST:
      return typeof d.list === 'string' ? t('imports:details.tagList', { list: t(`settings:lists.${d.list}`, { defaultValue: d.list }) }) : null;
    case ImportIssueCode.NOT_FOR_TYPE: {
      if (typeof d.type !== 'string') return null;
      const labels = MOVEMENT_IMPORT_TYPE_LABELS[d.type as MovementImportTypeValue] as { en: string; ar: string } | undefined;
      return t('imports:details.type', { type: labels ? labels[locale] : d.type });
    }
    case ImportIssueCode.ALREADY_IMPORTED: {
      const at = typeof d.committedAt === 'string' ? new Date(d.committedAt) : null;
      if (typeof d.fileName === 'string' && at && !Number.isNaN(at.getTime())) {
        return t('imports:details.alreadyImported', { file: d.fileName, day: dayInZone(at, timeZone) });
      }
      return typeof d.jobId === 'string' ? t('imports:details.alreadyImportedId', { id: d.jobId }) : null;
    }
    default:
      return null;
  }
}

/** The days the file was read as, months by name, so 5 December read as 12 May is seen before it is saved (D-217). */
function daysText(job: ImportJobDto, t: TFunction, locale: LocaleValue): string | null {
  const { firstDay, lastDay } = job.summary ?? {};
  if (typeof firstDay !== 'string' || typeof lastDay !== 'string') return null;
  const name = (day: string) => formatDayInWords(day, locale);
  return firstDay === lastDay
    ? t('imports:preview.oneDay', { day: name(firstDay) })
    : t('imports:preview.days', { from: name(firstDay), to: name(lastDay) });
}

interface ImportPreviewProps {
  /** The job as uploaded or opened from history. The parent keys this component by job id. */
  initial: ImportJobDto;
  /** The kind's custom field definitions, for the labels of their columns. */
  customFields: readonly FieldDefinitionDto[];
  /** After a commit attempt that may have changed the job, so the history can be read again. */
  onSettled: () => void;
}

/**
 * The preview of one import job (D-039, D-042): counts, the issues (errors first), the issue report,
 * the negative-balance acknowledgement, the commit with every outcome the API gives, and the undo of a
 * committed job (O1, D-121: a STORES_MANAGER, within 7 days).
 */
export function ImportPreview({ initial, customFields, onSettled }: ImportPreviewProps) {
  const { t, i18n } = useTranslation(['imports', 'common', 'settings']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { forError } = useErrorText();
  const report = useDownload();
  const timeZone = useCompanyTimeZone();
  const { session } = useAuth();
  const [job, setJob] = useState(initial);
  const [accepted, setAccepted] = useState(false);
  const [changed, setChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The commit's own re-check found negatives the preview never showed (A3's backstop, `details.backstop`):
  // no box can acknowledge them (D-042 covers only positions shown), so the way on is a fresh upload,
  // and Confirm stays off until then.
  const [uploadAgain, setUploadAgain] = useState(false);

  const issues = useMemo(() => [...job.issues].sort(isErrorFirst), [job.issues]);
  const errors = issues.filter((i) => i.severity === 'ERROR').length;
  const warnings = issues.length - errors;
  const negatives = issues.some((i) => i.code === ImportIssueCode.NEGATIVE_BALANCE);
  const planned = job.planned;
  const committed = job.status === ImportStatus.COMMITTED;
  const reversed = job.status === ImportStatus.REVERSED;
  const canConfirm = job.status === ImportStatus.VALIDATED && errors === 0 && (!negatives || accepted) && !busy && !uploadAgain;

  const days = daysText(job, t, locale);

  const reload = async () => {
    try {
      setJob(await api.getImport(job.id));
    } catch {
      // The error already shown says what happened; the stale preview stays.
    }
  };

  const commit = async () => {
    setBusy(true);
    setError(null);
    setUploadAgain(false);
    try {
      // An acknowledgement names the set this screen displayed (Ruling T6-c).
      const next = await api.commitImport(job.id, negatives && accepted, job.negativeKey);
      setJob(next);
      setAccepted(false);
      // INVALID (new errors) or VALIDATED (the negative positions moved): the data changed since the upload.
      setChanged(next.status !== ImportStatus.COMMITTED);
      onSettled();
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : null;
      const backstop = code === ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED && failure instanceof ApiError && failure.details?.backstop === true;
      setError(backstop ? t('preview.backstop') : forError(failure));
      setUploadAgain(backstop);
      setAccepted(false);
      // The line belongs to a commit that returned a job; a refusal says its own thing.
      setChanged(false);
      if (
        code === ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED ||
        code === ERROR_CODES.IMPORT_HAS_ERRORS ||
        code === ERROR_CODES.IMPORT_ALREADY_COMMITTED
      ) {
        await reload();
        onSettled();
      }
    } finally {
      setBusy(false);
    }
  };

  const severityWord = (s: ImportIssue['severity']) => (s === 'ERROR' ? t('preview.error') : t('preview.warning'));
  const rowText = (issue: ImportIssue) => {
    if (issue.row > 0) return formatInt(issue.row, locale);
    return issue.detail?.movementId ? t('preview.existingMovement') : t('preview.file');
  };

  return (
    <Card title={t('preview.title', { file: job.fileName })} className="space-y-4">

      <dl className="grid grid-cols-3 gap-3 text-center">
        <div className="rounded-control bg-surface p-3">
          <dt className="text-xs font-semibold text-ink-muted">{t('preview.rows')}</dt>
          <dd data-testid="count-rows" className="text-xl font-bold tabular-nums text-ink">{formatInt(job.rowCount, locale)}</dd>
        </div>
        <div className="rounded-control bg-danger-50 p-3">
          <dt className="text-xs font-semibold text-danger-700">{t('preview.errors')}</dt>
          <dd data-testid="count-errors" className="text-xl font-bold tabular-nums text-danger-700">{formatInt(errors, locale)}</dd>
        </div>
        <div className="rounded-control bg-warning-50 p-3">
          <dt className="text-xs font-semibold text-warning-700">{t('preview.warnings')}</dt>
          <dd data-testid="count-warnings" className="text-xl font-bold tabular-nums text-warning-700">{formatInt(warnings, locale)}</dd>
        </div>
      </dl>

      {planned && errors === 0 && !committed && !reversed && (
        <dl aria-label={t('preview.planned')} className="grid grid-cols-3 gap-3 text-center">
          {(
            [
              ['create', 'plannedCreate'],
              ['update', 'plannedUpdate'],
              ['skip', 'plannedSkip'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="rounded-control bg-surface p-3">
              <dt className="text-xs font-semibold text-ink-muted">{t(`preview.${label}`)}</dt>
              <dd data-testid={`planned-${key}`} className="text-xl font-bold tabular-nums text-ink">
                {formatInt(planned[key], locale)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {days && errors === 0 && !committed && !reversed && (
        <div data-testid="import-days" className="rounded-control bg-surface px-4 py-3 text-md text-ink">
          <p className="font-semibold">{days}</p>
          <p className="text-sm text-ink-muted">{t('preview.daysHint')}</p>
        </div>
      )}

      {changed && <Alert tone="warning">{t('preview.dataChanged')}</Alert>}
      {error && <Alert>{error}</Alert>}

      {committed && job.summary && (
        <div role="status" className="space-y-1 animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">
          <p className="font-semibold">{t('preview.committed')}</p>
          <ul className="space-y-0.5">
            {SUMMARY_KEYS.filter((k) => typeof job.summary?.[k] === 'number').map((k) => (
              <li key={k}>{t(`summary.${k}`, { n: formatInt(job.summary![k] as number, locale) })}</li>
            ))}
          </ul>
        </div>
      )}

      {reversed && (
        <p role="status" data-testid="import-reversed" className="rounded-control border border-slate-200 bg-surface px-3 py-2.5 text-sm font-semibold text-ink">
          {t('undo.done')}
        </p>
      )}

      {issues.length === 0 && !committed && !reversed && <p className="text-sm text-ink-muted">{t('preview.noIssues')}</p>}
      {errors > 0 && !committed && !reversed && <p className="text-sm text-ink-muted">{t('preview.hasErrors')}</p>}

      {issues.length > 0 && (
        <TableWrap label={t('preview.issuesTable')}>
          <table className={TABLE}>
            <caption className="sr-only">{t('preview.issuesTable')}</caption>
            <thead>
              <tr>
                <th scope="col" className={TH}>{t('preview.severity')}</th>
                <th scope="col" className={TH}>{t('preview.row')}</th>
                <th scope="col" className={TH}>{t('preview.column')}</th>
                <th scope="col" className={TH}>{t('preview.issue')}</th>
                <th scope="col" className={TH}>{t('preview.value')}</th>
              </tr>
            </thead>
            <tbody>
              {issues.map((issue, index) => {
                const detail = detailText(issue, t, { locale, timeZone, column: (key) => columnLabel(job.kind, key, customFields, locale) });
                return (
                  <tr key={index} data-severity={issue.severity} className="align-top">
                    <td className={`${TD} font-semibold ${issue.severity === 'ERROR' ? 'text-danger-700' : 'text-warning-700'}`}>
                      {severityWord(issue.severity)}
                    </td>
                    <td className={`${TD} tabular-nums`}>{rowText(issue)}</td>
                    <td className={TD}>{issue.column ? columnLabel(job.kind, issue.column, customFields, locale) : ''}</td>
                    <td className={TD}>
                      <div>{t(`issues.${issue.code}`, { defaultValue: issue.code })}</div>
                      {detail && <div className="text-xs text-ink-muted">{detail}</div>}
                    </td>
                    <td className={TD}>{issue.value !== undefined && <bdi>{issue.value}</bdi>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {issues.length > 0 && (
          <Button variant="ghost" className="min-h-11" loading={report.busy} onClick={() => void report.run(() => api.downloadImportIssues(job.id))}>
            {t('preview.downloadIssues')}
          </Button>
        )}
        {report.busy && <p role="status" className="text-sm text-ink-muted">{t('downloading')}</p>}
      </div>
      {report.error && <Alert>{report.error}</Alert>}

      {!committed && job.status === ImportStatus.VALIDATED && negatives && errors === 0 && (
        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
          <input
            type="checkbox"
            className="size-5"
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
          />
          {t('preview.acceptNegative')}
        </label>
      )}

      {committed && canUndoImport(job, session?.user.role, Date.now()) && (
        <ImportUndo
          job={job}
          onUndone={(next) => {
            setJob(next);
            onSettled();
          }}
        />
      )}

      {!committed && !reversed && (
        <Button writes className="min-h-11" disabled={!canConfirm} loading={busy} onClick={() => void commit()}>
          {t('preview.confirm')}
        </Button>
      )}
      {busy && <p role="status" className="text-sm text-ink-muted">{t('preview.committing')}</p>}
    </Card>
  );
}
