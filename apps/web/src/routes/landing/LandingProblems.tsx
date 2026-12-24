import { useTranslation } from 'react-i18next';

const PROBLEMS = ['spreadsheets', 'lost', 'transfers', 'value'] as const;

/** What the buyer recognises before the features (audit-23 row 5). */
export function LandingProblems() {
  const { t } = useTranslation('landing');
  return (
    <section aria-labelledby="problems-title" className="bg-white">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <h2 id="problems-title" className="text-center text-3xl font-semibold tracking-tight text-ink sm:text-5xl rtl:tracking-normal">{t('problems.title')}</h2>
        <ul className="mx-auto mt-10 grid max-w-4xl gap-x-12 sm:grid-cols-2">
          {PROBLEMS.map((key) => (
            <li key={key} className="border-t border-slate-200 py-5 text-lg leading-relaxed text-ink-muted">
              {t(`problems.items.${key}`)}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
