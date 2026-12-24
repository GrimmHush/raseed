import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { createCategorySchema, ERROR_CODES, Role, type LocaleValue } from '@raseed/shared';
import { useApi, type Category } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { itemFieldErrors, serverFields, useErrorText } from '../auth/formErrors';
import { displayName } from './itemName';
import { ReadOnlyReason } from './ReadOnlyReason';
import { Alert } from './ui/Alert';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { Input } from './ui/Input';
import { RetryButton } from './ui/RetryButton';
import { FieldError } from './ui/FieldError';

/**
 * The categories an item can be filed under, on the catalog screen: every role reads the list, only a
 * stores manager gets the form (section 4). Without it a new company could not add its first item,
 * because an item needs a category.
 */
export function CategoryPanel() {
  const { t, i18n } = useTranslation(['catalog', 'common']);
  const { session } = useAuth();
  const api = useApi();
  const { forCode, forError } = useErrorText();
  const locale = i18n.language as LocaleValue;

  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [namesError, setNamesError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setCategories(await api.listCategories());
      setLoadError(null);
    } catch (error) {
      setLoadError(forError(error));
    }
  }, [api, forError]);

  const signedIn = session !== null;
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

  if (!session) return null;
  const canAdd = session.user.role === Role.STORES_MANAGER;

  /** A named-pair failure shows once under the names; anything else is said at form level, never dropped. */
  function showFailure(fields: { path: string; code: string }[], fallback: string) {
    const mapped = itemFieldErrors(fields, { names: t('catalog:categories.namesRequired'), generic: '' });
    if (mapped.names) setNamesError(mapped.names);
    else setFormError(fallback);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNamesError(undefined);
    setFormError(null);
    const parsed = createCategorySchema.safeParse({ nameEn, nameAr });
    if (!parsed.success) {
      showFailure(
        parsed.error.issues.map((i) => ({ path: String(i.path[0] ?? ''), code: i.code })),
        forCode(ERROR_CODES.VALIDATION_FAILED),
      );
      return;
    }
    setSaving(true);
    try {
      await api.createCategory(parsed.data);
      setNameEn('');
      setNameAr('');
      await load();
    } catch (error) {
      // CATEGORY_NAME_TAKEN names no field (two unique indexes, English and Arabic, and the API does not say
      // which tripped), so it lands in the form-level message with every other failure that names none.
      showFailure(serverFields(error), forError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="categories-title" className="space-y-3">
      <h2 id="categories-title" className="text-lg font-semibold text-ink">{t('catalog:categories.title')}</h2>

      {loadError && (
        <div className="space-y-2">
          <Alert>{loadError}</Alert>
          <RetryButton onRetry={() => load()} />
        </div>
      )}

      {categories && (categories.length === 0 ? (
        <p className="text-ink-muted">{t('catalog:categories.empty')}</p>
      ) : (
        <ul aria-label={t('catalog:categories.listLabel')} className="flex flex-wrap gap-2">
          {categories.map((category) => (
            <li key={category.id} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-sm text-ink">
              <bdi>{displayName(category, locale)}</bdi>
            </li>
          ))}
        </ul>
      ))}

      {canAdd && categories && (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="max-w-md space-y-3">
          {formError && <Alert>{formError}</Alert>}
          <Field id="category-name-en" label={t('catalog:form.nameEn')} invalid={Boolean(namesError)} describedBy={namesError ? 'category-names-error' : undefined}>
            <Input value={nameEn} onChange={(event) => setNameEn(event.target.value)} />
          </Field>
          <Field
            id="category-name-ar"
            label={t('catalog:form.nameAr')}
            hint={t('catalog:categories.namesHint')}
            invalid={Boolean(namesError)}
            describedBy={namesError ? 'category-names-error' : undefined}
          >
            <Input value={nameAr} onChange={(event) => setNameAr(event.target.value)} />
          </Field>
          {namesError && <FieldError id="category-names-error" role="alert">{namesError}</FieldError>}
          <ReadOnlyReason />
          <Button type="submit" writes loading={saving}>{t('catalog:categories.add')}</Button>
        </form>
      )}
    </section>
  );
}
