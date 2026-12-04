import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatInt, formatMoney, Role, type LocaleValue } from '@raseed/shared';
import { useApi, type Asset } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useErrorText } from '../auth/formErrors';
import { AppHeader } from '../components/AppHeader';
import { AssetFormDialog, InactiveBadge } from '../components/AssetDialogs';
import { Alert } from '../components/ui/Alert';
import { ReadOnlyReason } from '../components/ReadOnlyReason';
import { Button } from '../components/ui/Button';

/**
 * Assets (HANDOVER 7.7, D-028): company-wide equipment. Total, assigned, lost, available and value are
 * the server figures shown as given; this screen does no arithmetic on them. Every role reads.
 */
export function Assets() {
  const { t, i18n } = useTranslation(['assets', 'common']);
  const locale = i18n.language as LocaleValue;
  const { session } = useAuth();
  const api = useApi();
  const { forError } = useErrorText();
  const [assets, setAssets] = useState<Asset[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const canWrite = session?.user.role === Role.STORES_MANAGER;
  // Only the latest read may set state: a slower, superseded response is dropped.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const result = await api.listAssets();
      if (mine !== latest.current) return;
      setAssets(result);
      setLoadError(null);
    } catch (failure) {
      if (mine !== latest.current) return;
      setAssets(null);
      setLoadError(forError(failure));
    }
  }, [api, forError]);
  const signedIn = session !== null;
  useEffect(() => { if (signedIn) void load(); }, [load, signedIn]);

  if (!session) return null;
  const th = 'px-3 py-2 text-start text-xs font-semibold text-slate-600';
  const td = 'px-3 py-2 text-start align-top tabular-nums';
  return (
    <div className="min-h-dvh">
      <AppHeader />
      <main className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <h1 className="text-2xl font-bold text-slate-900">{t('assets:title')}</h1>
        <p className="text-sm text-slate-600">{t('assets:intro')}</p>
        {canWrite && <Button writes className="min-h-11" onClick={() => setCreating(true)}>{t('assets:form.new')}</Button>}
        {canWrite && <ReadOnlyReason />}
        {loadError && (
          <div className="space-y-2">
            <Alert>{loadError}</Alert>
            <Button variant="ghost" className="min-h-11" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {assets && assets.length === 0 && <p className="text-slate-600">{t('assets:empty')}</p>}
        {assets && assets.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th scope="col" className={th}>{t('assets:name')}</th>
                  <th scope="col" className={th}>{t('assets:category')}</th>
                  <th scope="col" className={th}>{t('assets:total')}</th>
                  <th scope="col" className={th}>{t('assets:assigned')}</th>
                  <th scope="col" className={th}>{t('assets:lost')}</th>
                  <th scope="col" className={th}>{t('assets:available')}</th>
                  <th scope="col" className={th}>{t('assets:unitPrice')}</th>
                  <th scope="col" className={th}>{t('assets:value')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assets.map((a) => (
                  <tr key={a.id} data-testid="asset-row" className="text-slate-900">
                    <th scope="row" className={`${td} font-medium`}>
                      <Link className="text-brand-700 underline" to={`/assets/${a.id}`}><bdi>{a.name}</bdi></Link>
                      {!a.active && <> <InactiveBadge /></>}
                    </th>
                    <td className={td}>{a.category ? <bdi>{a.category}</bdi> : ''}</td>
                    <td className={td}>{formatInt(a.totalQty, locale)}</td>
                    <td className={td}>{formatInt(a.outstandingQty, locale)}</td>
                    <td className={td}>{formatInt(a.lostQty, locale)}</td>
                    <td className={td}>{formatInt(a.availableQty, locale)}</td>
                    <td className={td}>{formatMoney(a.unitPrice, locale)}</td>
                    <td className={td}>{formatMoney(a.value, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {creating && <AssetFormDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); void load(); }} />}
      </main>
    </div>
  );
}
