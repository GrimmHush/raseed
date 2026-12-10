import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { NeedsConnection } from '../routes/NeedsConnection';
import { useAuth } from './AuthProvider';

export const CHANGE_PASSWORD_PATH = '/account/password';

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
  // Until the boot-time refresh settles we do not know whether there is a
  // session; redirecting now would bounce a signed-in user through /login.
  if (restoring) return null;
  if (!session) return <Navigate to="/login" replace />;
  if (session.user.mustChangePassword && !passwordChange) return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  if (offline && !offlineOk) return <NeedsConnection />;
  return <>{children}</>;
}
