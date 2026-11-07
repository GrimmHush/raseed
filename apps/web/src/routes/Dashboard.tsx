import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthProvider';
import { AppHeader } from '../components/AppHeader';
import { isolateName } from '../components/isolateName';
import { Alert } from '../components/ui/Alert';

export function Dashboard() {
  const { t } = useTranslation(['common']);
  const { session } = useAuth();
  if (!session) return null;

  const trialDays = null as number | null; // M6 computes this from the subscription.

  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('common:dashboard.title')}</h1>
        <p className="text-slate-600">{isolateName(t, 'common:dashboard.welcome', session.user.name)}</p>

        {trialDays !== null && <Alert tone="warning">{t('common:subscription.trialing', { days: trialDays })}</Alert>}

        {/* M3 fills these tiles. They exist now so the empty state is the real
            layout rather than a placeholder screen that gets thrown away. */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(['stockValue', 'projects', 'openAlerts', 'inTransit'] as const).map((key) => (
            <div key={key} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-sm text-slate-500">{t(`common:dashboard.${key}`)}</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-400">—</p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <h2 className="text-lg font-semibold text-slate-800">{t('common:dashboard.emptyTitle')}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-slate-600">{t('common:dashboard.emptyBody')}</p>
        </div>
      </main>
    </div>
  );
}
