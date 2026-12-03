import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { AppHeader } from '../components/AppHeader';

/** Shown in offline mode (D-046) in place of every screen that reads or writes live server data. */
export function NeedsConnection() {
  const { t } = useTranslation('offline');
  return (
    <>
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('needsConnection.title')}</h1>
        <p className="text-slate-600">{t('needsConnection.body')}</p>
        <div className="flex flex-wrap gap-3">
          <Link to="/movements/new" className="rounded-lg bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-600">
            {t('needsConnection.recordMovement')}
          </Link>
          <Link to="/sync" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
            {t('needsConnection.sync')}
          </Link>
        </div>
      </main>
    </>
  );
}
