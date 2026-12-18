import { useTranslation } from 'react-i18next';

const PROBLEMS = ['spreadsheets', 'lost', 'transfers', 'value'] as const;

/** What the buyer recognises before the features (audit-23 row 5). */
export function LandingProblems() {
  const { t } = useTranslation('landing');
  return (
    <section aria-labelledby="problems-title" className="bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <h2 id="problems-title" className="text-center text-2xl font-bold text-ink">{t('problems.title')}</h2>
        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {PROBLEMS.map((key) => (
            <li key={key} className="rounded-card border border-slate-200 bg-white p-4 text-sm leading-relaxed text-ink-muted">
              {t(`problems.items.${key}`)}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
