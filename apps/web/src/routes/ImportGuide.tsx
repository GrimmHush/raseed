import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatInt, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, IMPORT_TEMPLATES, ImportKind, Role, type ImportKindValue, type LocaleValue } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { AppHeader } from '../components/AppHeader';

const STEPS = [1, 2, 3, 4, 5, 6] as const;
const RULES = ['dates', 'numbers', 'booleans', 'formulas'] as const;
/** The order the guide recommends (D-041): each file names what the earlier ones created. */
const ORDER: ImportKindValue[] = [ImportKind.ITEMS, ImportKind.OPENING_BALANCES, ImportKind.MOVEMENTS, ImportKind.ASSETS, ImportKind.PLAN_LINES];
/** The kinds whose templates carry company custom field columns (D-041, A6). */
const WITH_CUSTOM = new Set<ImportKindValue>([ImportKind.ITEMS, ImportKind.MOVEMENTS]);

const SECTION = 'rounded-xl border border-slate-200 bg-white p-4 sm:p-6';

/**
 * The in-app import guide (HANDOVER section 10): six steps with screenshots in the reader's language,
 * then a column reference generated from IMPORT_TEMPLATES so it cannot drift from the templates, then
 * the import order. Read-only and makes no API call, so MANAGEMENT can read it although every
 * /imports API route is the stores manager's (D-039).
 */
export function ImportGuide() {
  const { t, i18n } = useTranslation(['guide', 'imports']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const ar = locale === 'ar';
  const canImport = session?.user.role === Role.STORES_MANAGER;
  // The caps come from the API's own constants (D-039), so the guide cannot state other ones.
  const limits = { rows: formatInt(IMPORT_MAX_ROWS, locale), mb: formatInt(IMPORT_MAX_FILE_BYTES / (1024 * 1024), locale) };

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
        <p className="text-slate-700">{t('intro')}</p>
        {canImport && (
          <Link to="/imports" className="inline-flex min-h-11 items-center rounded-lg bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-600">
            {t('openCentre')}
          </Link>
        )}

        <ol aria-label={t('stepsLabel')} className="space-y-6">
          {STEPS.map((n) => {
            const title = t(`steps.${n}.title`);
            return (
              <li key={n} className={SECTION}>
                <p className="text-sm font-semibold text-brand-700">{t('step', { n: formatInt(n, locale) })}</p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">{title}</h2>
                <p className="mt-2 text-slate-700">{t(`steps.${n}.body`)}</p>
                {n === 3 && (
                  <ul className="mt-2 list-disc space-y-1 ps-6 text-sm text-slate-700">
                    {RULES.map((rule) => <li key={rule}>{t(`steps.3.rules.${rule}`, rule === 'formulas' ? limits : undefined)}</li>)}
                  </ul>
                )}
                <img
                  src={`/guide/${locale}/step-${n}.png`}
                  alt={t('screenshot', { title })}
                  width={1280}
                  height={800}
                  loading="lazy"
                  className="mt-4 h-auto w-full rounded-lg border border-slate-200"
                />
              </li>
            );
          })}
        </ol>

        <section aria-labelledby="guide-columns" className={`${SECTION} space-y-6`}>
          <div>
            <h2 id="guide-columns" className="text-xl font-bold text-slate-900">{t('columns.title')}</h2>
            <p className="mt-1 text-sm text-slate-700">{t('columns.intro')}</p>
          </div>
          {ORDER.map((kind) => {
            const template = IMPORT_TEMPLATES[kind];
            return (
              <div key={kind} className="space-y-2">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <caption className="pb-2 text-start text-lg font-semibold text-slate-800">{t(`imports:kinds.${kind}`)}</caption>
                    <thead className="bg-slate-50">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-start font-semibold text-slate-700">{t('columns.column')}</th>
                        <th scope="col" className="px-3 py-2 text-start font-semibold text-slate-700">{t('columns.status')}</th>
                        <th scope="col" className="px-3 py-2 text-start font-semibold text-slate-700">{t('columns.help')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {template.columns.map((c) => (
                        <tr key={c.key}>
                          <td className="px-3 py-2 align-top font-semibold text-slate-900">
                            <span>{ar ? c.labelAr : c.labelEn}</span>
                            {c.required && <span aria-hidden="true" className="text-red-700"> *</span>}
                          </td>
                          <td className={`px-3 py-2 align-top ${c.required ? 'font-semibold text-red-800' : 'text-slate-600'}`}>
                            {c.required ? t('columns.required') : t('columns.optional')}
                          </td>
                          <td className="px-3 py-2 align-top text-slate-700">{ar ? c.helpAr : c.helpEn}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {template.needsProject && <p className="text-sm text-slate-600">{t('columns.needsProject')}</p>}
                {WITH_CUSTOM.has(kind) && <p className="text-sm text-slate-600">{t('columns.custom')}</p>}
              </div>
            );
          })}
        </section>

        <section aria-labelledby="guide-notes" className={`${SECTION} space-y-2`}>
          <h2 id="guide-notes" className="text-xl font-bold text-slate-900">{t('notes.title')}</h2>
          <ul className="list-disc space-y-1 ps-6 text-slate-700">
            <li>{t('notes.openingDate')}</li>
            <li>{t('notes.reimport')}</li>
          </ul>
        </section>

        <section aria-labelledby="guide-order" className={`${SECTION} space-y-2`}>
          <h2 id="guide-order" className="text-xl font-bold text-slate-900">{t('order.title')}</h2>
          <p className="text-slate-700">{t('order.intro')}</p>
          <ol className="list-decimal space-y-1 ps-6 text-slate-800">
            {ORDER.map((kind) => <li key={kind}>{t(`imports:kinds.${kind}`)}</li>)}
          </ol>
          <p className="text-slate-700">{t('order.day')}</p>
        </section>
      </main>
    </div>
  );
}
