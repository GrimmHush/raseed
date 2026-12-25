import { useReducer, useRef, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { lazyRoute } from '../lazyRoute';
import { useOffline } from '../offline/OfflineProvider';
import { useAuth } from './AuthProvider';

/**
 * M22 T15 fix 1: its own chunk. NeedsConnection renders the whole AppShell (nav, banners, support dialog), and a static
 * import here put all of it in the initial JS of every page load, the sign-in screen and the landing page included.
 * The routes' Suspense and ChunkErrorBoundary (RouteChunks) cover it, and preloadOfflineRoutes fetches it with the
 * offline screens, so going offline never waits on the network for it.
 */
// Not a route: its load must not clear the chunk-reload flag (CHUNK_RELOAD_KEY), so `clearsFlag: false`.
export const NeedsConnection = lazyRoute(() => import('../routes/NeedsConnection'), 'NeedsConnection', { clearsFlag: false });

export const CHANGE_PASSWORD_PATH = '/account/password';

/**
 * True on a screen opened while the browser has no network, until it has one again (D-218): such a screen can load nothing,
 * and showed an error for each thing it asked for. A screen already open when the network goes stays: it may hold a half-filled form.
 * `letIn` is for a browser that is wrong about it: the server answered.
 */
function useOpenedOffline(): { openedOffline: boolean; letIn: () => void } {
  const online = useOffline()?.online ?? true;
  const { pathname } = useLocation();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const opened = useRef<{ pathname: string; offline: boolean } | null>(null);
  if (opened.current?.pathname !== pathname) opened.current = { pathname, offline: !online };
  else if (online && opened.current.offline) opened.current = { pathname, offline: false };
  const letIn = () => {
    opened.current = { pathname, offline: false };
    redraw();
  };
  return { openedOffline: opened.current.offline, letIn };
}

/**
 * `offlineOk` marks the few screens that work from the local store in offline mode (D-046): movement
 * entry, transfer receipt and /sync. Every other screen says it needs a connection instead.
 *
 * M8 Task 10: while the session must change a temporary password, every screen sends the user to the
 * change screen (the server refuses nearly everything else, PASSWORD_CHANGE_REQUIRED), offline too, since
 * nothing done meanwhile could sync. `passwordChange` marks that screen itself, which must not redirect.
 */
export function RequireAuth({ children, offlineOk = false, passwordChange = false }: {
  children: ReactNode;
  offlineOk?: boolean;
  passwordChange?: boolean;
}) {
  const { session, restoring, offline } = useAuth();
  const { openedOffline, letIn } = useOpenedOffline();
  // Until the boot-time refresh settles we do not know whether there is a
  // session; redirecting now would bounce a signed-in user through /login.
  if (restoring) return null;
  if (!session) return <Navigate to="/login" replace />;
  if (session.user.mustChangePassword && !passwordChange) return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  if ((offline || openedOffline) && !offlineOk) return <NeedsConnection onReachable={letIn} />;
  return <>{children}</>;
}
