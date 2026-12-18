import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { hasDirtyForm } from './dirtyForm';
import { applyUpdate, hasUpdateBanner, readUpdate, subscribeUpdate } from './updateStore';

/**
 * M21 Task 8: a signed-out page applies a waiting service worker by itself. Only AppShell mounts UpdateBanner, so
 * before this the landing, /ar, /login and the other signed-out pages kept running the old bundle until every tab
 * of the site closed.
 *
 * A page counts as public when it renders with no UpdateBanner (no AppShell) and the session has settled signed
 * out. The session check keeps the moments before a signed-in screen appears (the restore splash, a lazy chunk
 * loading) and the signed-in pages without AppShell (/terms, the temporary-password screen) under the banner rule:
 * never reloaded automatically.
 *
 * A form with typed input (useDirtyForm) defers the update to the next navigation: the effect runs again on every
 * location change, after the page left behind has cleared its mark. Mounted once, in TenantApp; the platform
 * console is outside it.
 */
export function PublicPageUpdate() {
  const { session, restoring } = useAuth();
  const { key } = useLocation();
  const { needRefresh } = useSyncExternalStore(subscribeUpdate, readUpdate);
  const signedOut = !restoring && session === null;
  const applied = useRef(false);

  useEffect(() => {
    if (applied.current || !needRefresh || !signedOut) return;
    if (hasUpdateBanner() || hasDirtyForm()) return;
    applied.current = true;
    void applyUpdate();
  }, [needRefresh, signedOut, key]);

  return null;
}
