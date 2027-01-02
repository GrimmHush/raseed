import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { dayInZone, formatQtyUnit, type LocaleValue } from '@raseed/shared';
import { useApi, type ReturnableIssue } from '../api/queries';
import { useCompanyTimeZone } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { returnableFromCache, useCacheRead } from '../offline/cache';
import { Alert } from './ui/Alert';
import { SelectField } from './ui/SelectField';

interface ReturnSourcePickerProps {
  projectId: string;
  itemId: string;
  /** The item's unit, shown beside the returnable quantity. */
  unit: string;
  /** The chosen issue's id, or '' for "Not from a specific issue". */
  value: string;
  onChange: (id: string, issue: ReturnableIssue | null) => void;
  /** The chosen issue, as soon as the list that holds it is read. */
  onFound?: (issue: ReturnableIssue) => void;
}

/**
 * Which issue a return from site is charged against. Optional: "Not from a specific issue" is a valid choice and is
 * always offered, even when the list cannot be loaded. Choosing an issue shows how much of it can still come back;
 * the server enforces that cap (RETURN_EXCEEDS_ISSUED), this only tells the user before they type. Offline (or on a
 * NETWORK failure) the list is the cached one (B4): the same query, over the last 90 days.
 */
export function ReturnSourcePicker({ projectId, itemId, unit, value, onChange, onFound }: ReturnSourcePickerProps) {
  const { t, i18n } = useTranslation('movements');
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const timeZone = useCompanyTimeZone();
  const { read } = useCacheRead();
  const [issues, setIssues] = useState<ReturnableIssue[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    const run = ++latest.current;
    setIssues([]);
    setLoadError(null);
    if (!projectId || !itemId) return;
    read(() => api.returnableIssues(projectId, itemId), (reference) => returnableFromCache(reference, projectId, itemId)).then(
      (list) => { if (run === latest.current) setIssues(list); },
      (failure) => { if (run === latest.current) setLoadError(forError(failure)); },
    );
  }, [api, forError, projectId, itemId, read]);

  const chosen = issues.find((issue) => issue.id === value) ?? null;
  useEffect(() => { if (chosen) onFound?.(chosen); }, [chosen, onFound]);
  const label = (issue: ReturnableIssue) =>
    [dayInZone(issue.occurredAt, timeZone), formatQtyUnit(issue.qty, unit, locale), [issue.block, issue.element].filter(Boolean).join(' / ')]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="space-y-2">
      {loadError && <Alert>{loadError}</Alert>}
      <SelectField
        id="movement-source"
        label={t('entry.source.label')}
        className="min-h-11"
        value={value}
        onChange={(event) => {
          const id = event.target.value;
          onChange(id, issues.find((issue) => issue.id === id) ?? null);
        }}
      >
        <option value="">{t('entry.source.none')}</option>
        {issues.map((issue) => <option key={issue.id} value={issue.id}>{label(issue)}</option>)}
        {/* A prefilled source (Edit and retry of a sync issue) the list no longer holds: shown, so the user sees what will be sent and can clear it. */}
        {value !== '' && !chosen && <option value={value}>{t('entry.source.notListed')}</option>}
      </SelectField>
      {chosen && (
        <p className="text-sm font-semibold text-ink">
          {t('entry.source.returnable', { qty: formatQtyUnit(chosen.returnableQty, unit, locale) })}
        </p>
      )}
    </div>
  );
}
