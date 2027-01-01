import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CURRENCIES, DEFAULT_CURRENCY, ERROR_CODES, HIDEABLE_ISSUE_FIELDS, updateCompanySchema, type CurrencyValue, type HideableIssueField } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type CompanySettings as Settings } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppShell } from '../components/shell/AppShell';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { isStaleWrite, StaleWriteAlert } from '../components/StaleWriteAlert';
import { westernDigits } from '../components/westernDigits';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Field } from '../components/ui/Field';
import { useFormErrors } from '../components/ui/formValidation';
import { Input } from '../components/ui/Input';
import { PageHeader } from '../components/ui/PageHeader';
import { SelectField } from '../components/ui/SelectField';
import { Page } from '../components/ui/Page';
import { RetryButton } from '../components/ui/RetryButton';
import { LoadingStatus } from '../components/ui/LoadingStatus';

const NUMBER_FIELDS = ['backdateLimitDays', 'expiryAlertDays', 'transferOverdueDays'] as const;
type NumberField = (typeof NUMBER_FIELDS)[number];

interface Values { name: string; timezone: string; currency: CurrencyValue; backdateLimitDays: string; expiryAlertDays: string; transferOverdueDays: string; hiddenIssueFields: HideableIssueField[]; autoItemCodes: boolean }

/**
 * Every zone the browser knows, and the saved one, which may be an older name for one of them. Null where the browser
 * cannot list them (Chrome and Edge before 99, Samsung Internet before 18, both above the floor): the zone is typed there.
 */
function timeZones(saved: string): string[] | null {
  const { supportedValuesOf } = Intl as { supportedValuesOf?: typeof Intl.supportedValuesOf };
  return supportedValuesOf ? [...new Set([saved, ...supportedValuesOf('timeZone')])].sort() : null;
}

const toValues = (s: Settings): Values => ({
  name: s.name,
  timezone: s.timezone,
  currency: s.currency ?? DEFAULT_CURRENCY,
  backdateLimitDays: String(s.backdateLimitDays),
  expiryAlertDays: String(s.expiryAlertDays),
  transferOverdueDays: String(s.transferOverdueDays),
  hiddenIssueFields: s.hiddenIssueFields ?? [],
  autoItemCodes: s.autoItemCodes ?? false,
});

/** Management's company settings: the timezone days are counted in and the alert and limit day counts (D-024). */
export function CompanySettings() {
  const { t } = useTranslation(['settings', 'common', 'movements']);
  const api = useApi();
  const { session, updateSessionCompany } = useAuth();
  const { forError, forCode, forIssues } = useErrorText();
  const [values, setValues] = useState<Values | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { errors, refuse, clear, formProps } = useFormErrors(() => (values ? parseValues(values).found : {}));
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  // O8 (D-128): the version the form was loaded at, sent back with the save; a newer one on the server refuses it.
  const [version, setVersion] = useState<number | undefined>(undefined);
  const [stale, setStale] = useState(false);
  const [currencyLocked, setCurrencyLocked] = useState(false);

  const signedIn = session !== null;
  const load = useCallback(async () => {
    try {
      const company = await api.getCompany();
      setValues(toValues(company));
      setVersion(company.version);
      setCurrencyLocked(company.currencyLocked ?? false);
      setStale(false);
      clear();
      setFormError(null);
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError, clear]);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  if (!session) return null;

  const set = (key: Exclude<keyof Values, 'hiddenIssueFields' | 'autoItemCodes'>, value: string) => {
    setValues((v) => (v ? { ...v, [key]: value } : v));
    setSaved(false);
  };
  const toggleHidden = (field: HideableIssueField, hidden: boolean) => {
    setValues((v) => (v ? { ...v, hiddenIssueFields: HIDEABLE_ISSUE_FIELDS.filter((f) => (f === field ? hidden : v.hiddenIssueFields.includes(f))) } : v));
    setSaved(false);
  };

  /** The one parse the submit, the blur and the keystroke checks share. */
  function parseValues(from: Values) {
    const input: Record<string, unknown> = { name: from.name.trim(), timezone: from.timezone.trim(), currency: from.currency, hiddenIssueFields: from.hiddenIssueFields, autoItemCodes: from.autoItemCodes, version };
    const found: Record<string, string> = {};
    for (const key of NUMBER_FIELDS) {
      const raw = westernDigits(from[key]).trim();
      if (/^\d+$/.test(raw)) input[key] = Number(raw);
      else found[key] = t('settings:company.invalidNumber');
    }
    const parsed = updateCompanySchema.safeParse(input);
    const issues = parsed.success ? {} : forIssues(parsed.error.issues);
    if (issues.name) found.name = issues.name;
    if (issues.timezone) found.timezone = forCode(ERROR_CODES.INVALID_TIMEZONE);
    for (const key of NUMBER_FIELDS) if (issues[key]) found[key] ??= issues[key];
    return { parsed, found };
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!values) return;
    clear();
    setFormError(null);
    setStale(false);
    setSaved(false);

    const { parsed, found } = parseValues(values);
    if (!parsed.success || Object.keys(found).length > 0) {
      refuse(found, event.currentTarget);
      if (Object.keys(found).length === 0) setFormError(forCode(ERROR_CODES.VALIDATION_FAILED));
      return;
    }

    setSaving(true);
    try {
      const after = await api.updateCompany(parsed.data);
      setValues(toValues(after));
      setVersion(after.version);
      // The saving user's own screens must count days in the new zone straight away, not after a refresh.
      updateSessionCompany({ timezone: after.timezone, name: after.name, currency: after.currency ?? DEFAULT_CURRENCY });
      setSaved(true);
    } catch (error) {
      if (isStaleWrite(error)) setStale(true);
      else if (error instanceof ApiError && error.code === ERROR_CODES.INVALID_TIMEZONE) refuse({ timezone: forError(error) });
      else {
        // CURRENCY_LOCKED: the company already has movements. The select goes back to what is saved.
        if (error instanceof ApiError && error.code === ERROR_CODES.CURRENCY_LOCKED) {
          setValues((v) => (v ? { ...v, currency: session?.company.currency ?? DEFAULT_CURRENCY } : v));
        }
        setFormError(forError(error));
      }
    } finally {
      setSaving(false);
    }
  }

  const numberLabel = (key: NumberField) => t(`settings:company.${key}`);

  const zones = values && timeZones(values.timezone);
  return (
    <AppShell>
      <Page width="form">
        <PageHeader title={t('settings:company.title')} />
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <RetryButton onRetry={() => load()} />
          </div>
        )}
        {values === null && loadError === null && <LoadingStatus shape="form" rows={6} />}
        {values && (
          <Card>
            <form onSubmit={(event) => void onSubmit(event)} {...formProps} noValidate className="space-y-4">
              {formError && <Alert>{formError}</Alert>}
              {stale && <StaleWriteAlert onReload={() => { setSaved(false); void load(); }} />}
              {saved && <p role="status" className="animate-settle rounded-control bg-success-50 px-4 py-3 text-md text-success-700">{t('settings:company.saved')}</p>}
              <Field id="company-name" label={t('settings:company.name')} error={errors.name} required>
                <Input name="name" value={values.name} autoComplete="organization" onChange={(event) => set('name', event.target.value)} />
              </Field>
              {zones ? (
                <SelectField
                  id="company-timezone"
                  name="timezone"
                  label={t('settings:company.timezone')}
                  hint={t('settings:company.timezoneHint')}
                  error={errors.timezone}
                  value={values.timezone}
                  onChange={(event) => set('timezone', event.target.value)}
                >
                  {zones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
                </SelectField>
              ) : (
                <Field id="company-timezone" label={t('settings:company.timezone')} hint={t('settings:company.timezoneHint')} error={errors.timezone} required>
                  <Input name="timezone" ltr value={values.timezone} autoComplete="off" onChange={(event) => set('timezone', event.target.value)} />
                </Field>
              )}
              <SelectField
                id="company-currency"
                label={t('settings:company.currency')}
                hint={t(currencyLocked ? 'settings:company.currencyLocked' : 'settings:company.currencyHint')}
                disabled={currencyLocked}
                value={values.currency}
                onChange={(event) => { setValues((v) => (v ? { ...v, currency: event.target.value as CurrencyValue } : v)); setSaved(false); }}
              >
                {CURRENCIES.map((code) => <option key={code} value={code}>{t(`common:currency.${code}`)}</option>)}
              </SelectField>
              {NUMBER_FIELDS.map((key) => (
                <Field key={key} id={`company-${key}`} label={numberLabel(key)} error={errors[key]} required>
                  <Input name={key} ltr inputMode="numeric" value={values[key]} onChange={(event) => set(key, westernDigits(event.target.value))} />
                </Field>
              ))}
              <div>
                <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={values.autoItemCodes}
                    aria-describedby="company-auto-codes-hint"
                    onChange={(event) => { setValues((v) => (v ? { ...v, autoItemCodes: event.target.checked } : v)); setSaved(false); }}
                    className="size-5"
                  />
                  {t('settings:company.autoItemCodes')}
                </label>
                <p id="company-auto-codes-hint" className="text-sm text-ink-subtle">{t('settings:company.autoItemCodesHint')}</p>
              </div>
              <fieldset className="space-y-1">
                <legend className="text-sm font-semibold text-ink">{t('settings:company.hiddenFields')}</legend>
                <p className="text-sm text-ink-subtle">{t('settings:company.hiddenFieldsHint')}</p>
                {HIDEABLE_ISSUE_FIELDS.map((field) => (
                  <label key={field} className="flex min-h-11 items-center gap-3 text-sm font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={values.hiddenIssueFields.includes(field)}
                      onChange={(event) => toggleHidden(field, event.target.checked)}
                      className="size-5"
                    />
                    {t(`movements:entry.tags.${field}`)}
                  </label>
                ))}
              </fieldset>
              <ReadOnlyReason />
              <Button type="submit" writes loading={saving}>{t('common:actions.save')}</Button>
          </form>
          </Card>
        )}
      </Page>
    </AppShell>
  );
}
