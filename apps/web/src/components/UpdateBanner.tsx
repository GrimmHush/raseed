import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { hasDirtyForm, suppressUnloadWarning } from '../pwa/dirtyForm';
import { applyUpdate, dismissUpdate, readUpdate, subscribeUpdate, useUpdateBannerHost } from '../pwa/updateStore';
import { Notice } from './ui/Notice';

/** "New version available — Reload" (D-047). Reload is always the user's choice; a dirty form asks first. */
export function UpdateBanner() {
  const { t } = useTranslation('common');
  const { needRefresh, required } = useSyncExternalStore(subscribeUpdate, readUpdate);
  // Mounted (in AppShell), the banner owns the update: a signed-out page's automatic apply stands back (M21 Task 8).
  useUpdateBannerHost();
  if (!needRefresh && !required) return null;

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
    <Notice role="status">
      <span>{required ? t('update.required') : t('update.available')}</span>
      <span className="flex items-center gap-2">
        <button type="button" onClick={reload} className="min-h-11 px-3 font-semibold text-brand-700 underline">
          {t('update.reload')}
        </button>
        <button type="button" onClick={dismissUpdate} className="min-h-11 px-3 text-ink-muted">
          {t('update.dismiss')}
        </button>
      </span>
    </Notice>
  );
}
