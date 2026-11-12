import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ERROR_CODES, formatQty, MovementType, ProjectStatus, Role, type LocaleValue } from '@raseed/shared';
import { ApiError } from '../api/client';
import { useApi, type Item, type Project } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { serverFields, useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { isolateName } from '../components/isolateName';
import { ItemPicker } from '../components/ItemPicker';
import { westernDigits } from '../components/westernDigits';
import {
  buildEntry,
  exceedsAvailable,
  earliestAllowedDay,
  localDay,
  movementFieldErrors,
  type EntryErrors,
  type EntryType,
} from '../components/movementBody';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { SelectField } from '../components/ui/SelectField';

/**
 * Receipt, issue and (for a stores manager) opening balance on one screen. Built for a phone on a
 * building site: one column, decimal keypads, and 44px targets. The balance fetched here is a cache
 * that warns early; the server's check is the one that refuses, and both reach the user.
 */
export function MovementEntry() {
  const { t } = useTranslation(['movements', 'common']);
  const api = useApi();
  const { forError } = useErrorText();
  const { session } = useAuth();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [backdateLimitDays, setBackdateLimitDays] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    // The limit only bounds the date input. Failing to read it must not stop a movement being entered:
    // the server enforces the limit either way.
    api.me().then((me) => { if (live) setBackdateLimitDays(me.company.backdateLimitDays); }).catch(() => undefined);
    void (async () => {
      try {
        const { projects: list } = await api.listProjects();
        if (!live) return;
        // An archived project refuses writes, so it is not offered; the server refuses it regardless.
        setProjects(list.filter((p) => p.status === ProjectStatus.ACTIVE));
        setLoadError(null);
      } catch (failure) {
        if (live) setLoadError(forError(failure));
      }
    })();
    return () => { live = false; };
  }, [api, forError, attempt]);

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('movements:entry.title')}</h1>
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {session && projects && (projects.length === 0 ? <p className="text-slate-600">{t('movements:entry.noProjects')}</p> : <EntryForm projects={projects} backdateLimitDays={backdateLimitDays} />)}
      </main>
    </div>
  );
}

/** The cached balance and which item and project it was read for, so a stale answer is never shown for another pair. */
interface Cached { key: string; qty: string }

function EntryForm({ projects, backdateLimitDays }: { projects: Project[]; backdateLimitDays: number | null }) {
  const { t, i18n } = useTranslation(['movements', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const locale = i18n.language as LocaleValue;
  const role = session?.user.role;

  const [type, setType] = useState<EntryType>(MovementType.RECEIPT);
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0]!.id : '');
  const [item, setItem] = useState<Item | null>(null);
  const [qty, setQty] = useState('');
  const [date, setDate] = useState(() => localDay(new Date()));
  const [price, setPrice] = useState('');
  const [errors, setErrors] = useState<EntryErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cached, setCached] = useState<Cached | null>(null);
  const latest = useRef(0);

  const project = projects.find((p) => p.id === projectId);
  // The service enforces this per project (section 4); the field is hidden to match, not to protect.
  const canEnterPrices = role !== Role.STOREKEEPER || Boolean(project?.storekeeperCanEnterPrices);
  // A stores manager may back-date past the limit, so their input is not bounded; everyone else's is, up front.
  const earliest = role !== Role.STORES_MANAGER && backdateLimitDays !== null ? earliestAllowedDay(new Date(), backdateLimitDays) : undefined;
  const priceOffered = type === MovementType.OPENING_BALANCE || (type === MovementType.RECEIPT && canEnterPrices);

  const itemId = item?.id;
  const loadBalance = useCallback(async () => {
    const run = ++latest.current;
    if (!itemId || !projectId) {
      setCached(null);
      return;
    }
    try {
      const balance = await api.stockBalance(itemId, projectId);
      if (run === latest.current) setCached({ key: `${itemId}:${projectId}`, qty: balance.qty });
    } catch {
      // No cache means no early warning. The server still decides, so this is not worth interrupting entry for.
      if (run === latest.current) setCached(null);
    }
  }, [api, itemId, projectId]);
  useEffect(() => { void loadBalance(); }, [loadBalance]);

  const available = item && cached?.key === `${item.id}:${projectId}` ? cached.qty : null;
  const overIssue = type === MovementType.ISSUE && available !== null && exceedsAvailable(qty, available);

  function edited() {
    setSaved(false);
    setFormError(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    setSaved(false);
    const built = buildEntry({ type, projectId, itemId: item?.id ?? '', qty, date, price, priceOffered }, new Date());
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setSaving(true);
    try {
      if (built.type === MovementType.ISSUE) await api.createIssue(built.body);
      else if (built.type === MovementType.RECEIPT) await api.createReceipt(built.body);
      else await api.createOpeningBalance(built.body as Parameters<typeof api.createOpeningBalance>[0]);
      setSaved(true);
      // Ready for the next one: the item and quantity are what change between entries, so they are
      // cleared (a stale item is how the wrong one gets issued); type, project and date carry over.
      setItem(null);
      setQty('');
      setPrice('');
    } catch (failure) {
      const mapped = movementFieldErrors(serverFields(failure));
      if (Object.keys(mapped).length > 0) setErrors(mapped);
      else setFormError(forError(failure));
      // The server's refusal stands. The cache that let the attempt look fine is re-read, not trusted again.
      if (failure instanceof ApiError && failure.code === ERROR_CODES.INSUFFICIENT_STOCK) void loadBalance();
    } finally {
      setSaving(false);
    }
  }

  const errorText = (key: keyof EntryErrors) => (errors[key] ? t(`movements:entry.errors.${key}`) : undefined);
  const typeOptions: EntryType[] = [
    MovementType.RECEIPT,
    MovementType.ISSUE,
    ...(role === Role.STORES_MANAGER ? [MovementType.OPENING_BALANCE] : []),
  ];
  const warningId = 'movement-over-issue';

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="space-y-5">
      {formError && <Alert>{formError}</Alert>}
      {saved && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">{t('movements:entry.saved')}</p>}

      <SelectField
        id="movement-type"
        label={t('movements:entry.type')}
        className="min-h-11"
        value={type}
        onChange={(event) => { setType(event.target.value as EntryType); setPrice(''); setErrors({}); edited(); }}
      >
        {typeOptions.map((option) => <option key={option} value={option}>{t(`movements:types.${option}`)}</option>)}
      </SelectField>

      <SelectField
        id="movement-project"
        label={t('movements:entry.project')}
        className="min-h-11"
        value={projectId}
        onChange={(event) => { setProjectId(event.target.value); edited(); }}
      >
        <option value="">{t('movements:entry.projectPlaceholder')}</option>
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </SelectField>
      {errors.project && <p role="alert" className="text-xs font-medium text-red-700">{errorText('project')}</p>}

      <ItemPicker selected={item} onSelect={(picked) => { setItem(picked); edited(); }} onClear={() => setItem(null)} error={errorText('item')} />
      {item && available !== null && (
        <p className="text-sm font-semibold text-slate-700">
          {isolateName(t, 'movements:entry.available', item.unit, { qty: formatQty(available, locale) })}
        </p>
      )}

      <Field
        id="movement-qty"
        label={t('movements:entry.qty')}
        error={errorText('qty')}
        invalid={overIssue}
        describedBy={overIssue ? warningId : undefined}
      >
        <Input ltr className="min-h-11" inputMode="decimal" value={qty} onChange={(event) => { setQty(westernDigits(event.target.value)); edited(); }} />
      </Field>
      {overIssue && item && available !== null && (
        <p id={warningId} role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          {isolateName(t, 'movements:entry.overIssue', item.unit, { qty: formatQty(available, locale) })}
        </p>
      )}

      {priceOffered && (
        <Field
          id="movement-price"
          label={t(type === MovementType.OPENING_BALANCE ? 'movements:entry.cost' : 'movements:entry.price')}
          hint={type === MovementType.RECEIPT ? t('movements:entry.priceHint') : undefined}
          error={errorText('price')}
        >
          <Input ltr className="min-h-11" inputMode="decimal" value={price} onChange={(event) => { setPrice(westernDigits(event.target.value)); edited(); }} />
        </Field>
      )}

      <Field id="movement-date" label={t('movements:entry.date')} error={errorText('future') ?? errorText('date')}>
        <Input ltr type="date" className="min-h-11" value={date} min={earliest} max={localDay(new Date())} onChange={(event) => { setDate(event.target.value); edited(); }} />
      </Field>

      <Button type="submit" loading={saving} className="min-h-11 w-full">{t('movements:entry.submit')}</Button>
    </form>
  );
}
