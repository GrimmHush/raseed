import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { hasDirtyForm, suppressUnloadWarning } from '../pwa/dirtyForm';
import { applyUpdate, dismissUpdate, readUpdate, subscribeUpdate, useUpdateBannerHost } from '../pwa/updateStore';

/** "New version available — Reload" (D-047). Reload is always the user's choice; a dirty form asks first. */
export function UpdateBanner() {
  const { t } = useTranslation('common');
  const { needRefresh, offlineReady, required } = useSyncExternalStore(subscribeUpdate, readUpdate);
  // Mounted (in AppShell), the banner owns the update: a signed-out page's automatic apply stands back (M21 Task 8).
  useUpdateBannerHost();
  if (!needRefresh && !offlineReady && !required) return null;

  function reload() {
    if (hasDirtyForm() && !window.confirm(t('update.confirmDirty'))) return;
    // Required (M13-e) but no worker is waiting yet: skip-waiting would do nothing, so reload the page. The user has
    // confirmed (or nothing is unsaved), so the unsaved-changes beforeunload must not ask again, as applyUpdate ensures.
    if (needRefresh) void applyUpdate();
    else {
      suppressUnloadWarning();
      window.location.reload();
    }
  }

  return (
    <div role="status" className="flex items-center justify-between gap-3 bg-brand-50 px-4 py-2 text-sm text-brand-700">
      <span>{required ? t('update.required') : needRefresh ? t('update.available') : t('update.offlineReady')}</span>
      <span className="flex items-center gap-2">
        {(needRefresh || required) && (
          <button type="button" onClick={reload} className="min-h-11 rounded-full bg-brand-700 px-4 font-semibold transition duration-150 hover:bg-brand-800 active:scale-[0.97] text-white">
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
