import { useTranslation } from 'react-i18next';
import { AppHeader } from '../components/AppHeader';

/** The sync page (D-046). A placeholder until Task 7 lists queued entries and sync issues. */
export function Sync() {
  const { t } = useTranslation('offline');
  return (
    <>
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('sync.title')}</h1>
        <p className="text-slate-600">{t('sync.placeholder')}</p>
      </main>
    </>
  );
}
