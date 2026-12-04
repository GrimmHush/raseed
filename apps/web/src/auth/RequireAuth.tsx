import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { NeedsConnection } from '../routes/NeedsConnection';
import { useAuth } from './AuthProvider';

/**
 * `offlineOk` marks the few screens that work from the local store in offline mode (D-046): movement
 * entry, transfer receipt and /sync. Every other screen says it needs a connection instead.
 */
export function RequireAuth({ children, offlineOk = false }: { children: ReactNode; offlineOk?: boolean }) {
  const { session, restoring, offline } = useAuth();
  // Until the boot-time refresh settles we do not know whether there is a
  // session; redirecting now would bounce a signed-in user through /login.
  if (restoring) return null;
  if (!session) return <Navigate to="/login" replace />;
  if (offline && !offlineOk) return <NeedsConnection />;
  return <>{children}</>;
}
