import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth } from './AuthProvider';

/**
 * A UX guard, not a security boundary: it keeps a screen from rendering for a role
 * the navigation hides it from. The API refusing the call is what protects the
 * data (HANDOVER section 4). Place it inside RequireAuth, which settles the session first.
 */
export function RequireRole({ roles, children }: { roles: readonly string[]; children: ReactNode }) {
  const { session } = useAuth();
  return session && roles.includes(session.user.role) ? <>{children}</> : <Navigate to="/" replace />;
}
