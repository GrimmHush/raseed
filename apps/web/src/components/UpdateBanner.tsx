import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { hasDirtyForm } from '../pwa/dirtyForm';
import { applyUpdate, dismissUpdate, readUpdate, subscribeUpdate } from '../pwa/updateStore';

/** "New version available — Reload" (D-047). Reload is always the user's choice; a dirty form asks first. */
export function UpdateBanner() {
  const { t } = useTranslation('common');
  const { needRefresh, offlineReady } = useSyncExternalStore(subscribeUpdate, readUpdate);
  if (!needRefresh && !offlineReady) return null;

  function reload() {
    if (hasDirtyForm() && !window.confirm(t('update.confirmDirty'))) return;
    void applyUpdate();
  }

  return (
    <div role="status" className="flex items-center justify-between gap-3 bg-brand-50 px-4 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-sm text-brand-700">
      <span>{needRefresh ? t('update.available') : t('update.offlineReady')}</span>
      <span className="flex items-center gap-2">
        {needRefresh && (
          <button type="button" onClick={reload} className="min-h-11 rounded-md bg-brand-700 px-3 font-medium text-white">
            {t('update.reload')}
          </button>
        )}
        <button type="button" onClick={dismissUpdate} className="min-h-11 px-3">
          {t('update.dismiss')}
        </button>
      </span>
    </div>
  );
}
