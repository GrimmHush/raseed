import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { upsertItemMinSchema } from '@raseed/shared';
import { useApi, type ItemProjectMin } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { isStaleWrite, StaleWriteAlert } from './StaleWriteAlert';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { westernDigits } from './westernDigits';
import { FieldError } from './ui/FieldError';

/** `version` (O8, D-128): the override's version as last loaded or saved, sent back with the row's save. */
interface RowState { text: string; saving: boolean; saved: boolean; error: string | null; stale: boolean; version: number | undefined }

const rowState = (row: ItemProjectMin): RowState => ({ text: row.minQty ?? '', saving: false, saved: false, error: null, stale: false, version: row.version });

/**
 * A stores manager's per-project minimum quantities for one item (HANDOVER 7.1). Each row saves on its own;
 * a blank value clears the override so the item's general minimum applies again. The API refuses anyone else.
 * A row saved from an outdated copy (STALE_WRITE) offers Reload, which reads that row again and leaves the others'
 * unsaved input alone.
 */
export function ProjectMinTable({ itemId }: { itemId: string }) {
  const { t } = useTranslation('catalog');
  const api = useApi();
  const { forError } = useErrorText();
  const [rows, setRows] = useState<ItemProjectMin[] | null>(null);
  const [state, setState] = useState<Record<string, RowState>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await api.listItemProjectMins(itemId);
      setRows(list);
      setState(Object.fromEntries(list.map((r) => [r.projectId, rowState(r)])));
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError, itemId]);
  useEffect(() => { void load(); }, [load]);

  const patch = (projectId: string, change: Partial<RowState>) =>
    setState((s) => ({ ...s, [projectId]: { ...s[projectId]!, ...change } }));

  /** Reads the list again and resets this row only (its value and version); every other row keeps what is typed. */
  async function reloadRow(projectId: string) {
    try {
      const list = await api.listItemProjectMins(itemId);
      setRows(list);
      const fresh = list.find((r) => r.projectId === projectId);
      setState((s) => {
        const next = { ...s };
        for (const r of list) if (!next[r.projectId] || r === fresh) next[r.projectId] = rowState(r);
        if (!fresh) delete next[projectId];
        return next;
      });
    } catch (error) {
      patch(projectId, { stale: false, error: forError(error) });
    }
  }

  async function save(projectId: string) {
    const text = westernDigits(state[projectId]?.text ?? '').trim();
    const input = { projectId, itemId, minQty: text === '' ? null : text };
    // Only the quantity is checked here; the ids come from the server's own list.
    if (!upsertItemMinSchema.shape.minQty.safeParse(input.minQty).success) {
      patch(projectId, { error: t('form.projectMins.invalid'), saved: false });
      return;
    }
    patch(projectId, { saving: true, error: null, saved: false, stale: false });
    try {
      const result = await api.setItemProjectMin(itemId, { projectId, minQty: input.minQty, version: state[projectId]?.version });
      patch(projectId, { saving: false, saved: true, text: result.minQty ?? '', version: result.version });
    } catch (error) {
      if (isStaleWrite(error)) patch(projectId, { saving: false, stale: true });
      else patch(projectId, { saving: false, error: forError(error) });
    }
  }

  return (
    <section aria-labelledby="item-project-mins" className="space-y-3">
      <div>
        <h2 id="item-project-mins" className="text-xl font-semibold tracking-tight rtl:tracking-normal text-ink">{t('form.projectMins.title')}</h2>
        <p className="text-xs text-ink-muted">{t('form.projectMins.hint')}</p>
      </div>
      {loadError && (
        <Alert>{t('form.projectMins.loadFailed')} {loadError}</Alert>
      )}
      <ul className="space-y-3">
        {rows?.map((row) => {
          const s = state[row.projectId];
          if (!s) return null;
          const inputId = `item-min-${row.projectId}`;
          return (
            <li key={row.projectId} className="space-y-1">
              <label htmlFor={inputId} className="block text-sm font-semibold text-ink">{row.projectName}</label>
              <div className="flex items-start gap-2">
                <Input
                  id={inputId}
                  ltr
                  inputMode="decimal"
                  aria-label={t('form.projectMins.qty', { project: row.projectName })}
                  invalid={Boolean(s.error)}
                  value={s.text}
                  onChange={(event) => patch(row.projectId, { text: westernDigits(event.target.value), saved: false, error: null })}
                />
                <Button type="button" variant="ghost" loading={s.saving} aria-label={t('form.projectMins.save', { project: row.projectName })} onClick={() => void save(row.projectId)}>
                  {t('form.projectMins.saveShort')}
                </Button>
              </div>
              {s.error && <FieldError role="alert">{s.error}</FieldError>}
              {s.stale && <StaleWriteAlert onReload={() => void reloadRow(row.projectId)} />}
              {s.saved && <p role="status" className="text-sm text-success-700">{t('form.projectMins.saved')}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
