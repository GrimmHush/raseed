import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './AuthProvider';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { session, restoring } = useAuth();
  // Until the boot-time refresh settles we do not know whether there is a
  // session; redirecting now would bounce a signed-in user through /login.
  if (restoring) return null;
  return session ? <>{children}</> : <Navigate to="/login" replace />;
}
