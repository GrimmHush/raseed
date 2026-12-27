import { Fragment, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ERROR_CODES,
  IMPORT_UNDO_WINDOW_MS,
  ImportStatus,
  ImportUndoReason,
  Role,
  type ImportJobDto,
  type ImportUndoReasonDetail,
  type LocaleValue,
} from '@raseed/shared';
import { ApiError } from '../../api/client';
import { useApi } from '../../api/queries';
import { useErrorText } from '../../auth/formErrors';
import { ReadOnlyReason } from '../ReadOnlyReason';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { Input } from '../ui/Input';

/** The undo reason's bounds, as `importUndoSchema` reads it (D-121). */
const REASON_MAX = 500;

/**
 * Whether the Undo button is offered (O1, D-121): a COMMITTED job, to a STORES_MANAGER, until `committedAt` plus
 * 7 x 24 hours (the instant itself included, as the server judges it). The server decides again; a job committed
 * before imports were tagged is offered and refused there with IMPORT_UNDO_EXPIRED.
 */
export function canUndoImport(job: Pick<ImportJobDto, 'status' | 'committedAt'>, role: string | undefined, now: number): boolean {
  if (job.status !== ImportStatus.COMMITTED || role !== Role.STORES_MANAGER || job.committedAt === null) return false;
  const committedAt = Date.parse(job.committedAt);
  return !Number.isNaN(committedAt) && now <= committedAt + IMPORT_UNDO_WINDOW_MS;
}

// A private-use mark that cannot occur in a translation, a code or a file name (ImportPreview's MARKS idea).
const SLOT = '\uE001';

/** `text` with its one SLOT replaced by `node`: the value is isolated (<bdi>), never spliced into the sentence. */
function withSlot(text: string, node: ReactNode): ReactNode {
  return text.split(SLOT).map((piece, i) => (
    <Fragment key={i}>
      {i > 0 && node}
      {piece}
    </Fragment>
  ));
}

/** The codes reasons name in a sentence: ITEM_IN_USE and ITEM_EDITED list the item codes. */
const LISTS_ITEMS = new Set<string>([ImportUndoReason.ITEM_IN_USE, ImportUndoReason.ITEM_EDITED]);

/**
 * IMPORT_UNDO_UNSAFE's reasons as sentences, one per kind of reason and in a fixed order, never per row: a
 * thousand-row file refused for one reason reads as one line. Item codes are listed (the user can find them), each
 * in its own <bdi> so a Latin code keeps its order inside an Arabic sentence; movement, asset and plan line ids are
 * not (they mean nothing on screen).
 */
export function undoReasonLines(
  reasons: readonly ImportUndoReasonDetail[],
  t: (key: string, opts?: Record<string, unknown>) => string,
  locale: LocaleValue,
): { code: string; node: ReactNode }[] {
  const order = Object.values(ImportUndoReason);
  const codes = order.filter((code) => reasons.some((r) => r.code === code));
  const separator = locale === 'ar' ? '، ' : ', ';
  return codes.map((code) => {
    if (!LISTS_ITEMS.has(code)) return { code, node: t(`imports:undo.reasons.${code}`) };
    const items = [...new Set(reasons.filter((r) => r.code === code && r.itemCode).map((r) => r.itemCode!))];
    const list = items.map((item, i) => (
      <Fragment key={item}>
        {i > 0 && separator}
        <bdi>{item}</bdi>
      </Fragment>
    ));
    return { code, node: withSlot(t(`imports:undo.reasons.${code}`, { items: SLOT }), list) };
  });
}

/**
 * Undo of a committed import (O1, C22-C24): the button, then a modal dialog asking for the reason. A refusal
 * (IMPORT_UNDO_UNSAFE) lists its reasons in the dialog; an ITEMS job whose items are in use is offered to
 * deactivate them instead (`canDeactivate`). Nothing changes until the server answers 200 with the REVERSED job.
 */
export function ImportUndo({ job, onUndone }: { job: ImportJobDto; onUndone: (next: ImportJobDto) => void }) {
  const { t, i18n } = useTranslation(['imports', 'common']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { forError } = useErrorText();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [reasons, setReasons] = useState<{ code: string; node: ReactNode }[]>([]);
  const [canDeactivate, setCanDeactivate] = useState(false);
  const [saving, setSaving] = useState(false);

  const close = () => {
    setOpen(false);
    setReason('');
    setInvalid(false);
    setFailure(null);
    setReasons([]);
    setCanDeactivate(false);
  };

  async function send(deactivateItems: boolean) {
    setFailure(null);
    setReasons([]);
    const text = reason.trim();
    if (text.length === 0 || text.length > REASON_MAX) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setSaving(true);
    try {
      const next = await api.undoImport(job.id, deactivateItems ? { reason: text, deactivateItems: true } : { reason: text });
      close();
      onUndone(next);
    } catch (error) {
      setFailure(forError(error));
      if (error instanceof ApiError && error.code === ERROR_CODES.IMPORT_UNDO_UNSAFE) {
        const list = Array.isArray(error.details?.reasons) ? (error.details.reasons as ImportUndoReasonDetail[]) : [];
        setReasons(undoReasonLines(list, t, locale));
        setCanDeactivate(error.details?.canDeactivate === true);
      } else {
        setCanDeactivate(false);
      }
    } finally {
      setSaving(false);
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send(false);
  };

  return (
    <>
      <Button variant="secondary" writes className="min-h-11" onClick={() => setOpen(true)}>
        {t('undo.button')}
      </Button>
      {open && (
        <Dialog open onClose={close} title={withSlot(t('undo.title', { file: SLOT }), <bdi>{job.fileName}</bdi>)}>
          <form onSubmit={submit} noValidate className="space-y-4">
            <p className="text-sm text-ink-muted">{t(`undo.body.${job.kind}`)}</p>
            {failure && (
              <Alert>
                <p>{failure}</p>
                {reasons.length > 0 && (
                  <ul data-testid="undo-reasons" className="mt-1 list-disc space-y-0.5 ps-5">
                    {reasons.map((line) => (
                      <li key={line.code}>{line.node}</li>
                    ))}
                  </ul>
                )}
              </Alert>
            )}
            {canDeactivate && (
              <div className="space-y-2 rounded-control border border-slate-200 p-3">
                <p className="text-sm text-ink">{t('undo.deactivateOffer')}</p>
                <Button variant="ghost" writes className="min-h-11" loading={saving} onClick={() => void send(true)}>
                  {t('undo.deactivate')}
                </Button>
              </div>
            )}
            <Field id="undo-reason" label={t('undo.reason')} error={invalid ? t('undo.reasonInvalid') : undefined}>
              <Input className="min-h-11" maxLength={REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
            <ReadOnlyReason />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" className="min-h-11" onClick={close}>{t('common:actions.cancel')}</Button>
              <Button type="submit" writes loading={saving} className="min-h-11">{t('undo.confirm')}</Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
