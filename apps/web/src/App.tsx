import { BrowserRouter, Navigate, useRoutes, type RouteObject } from 'react-router-dom';
import { COMPANY_WIDE_ROLES } from '@raseed/shared';
import { AuthProvider } from './auth/AuthProvider';
import { RequireAuth } from './auth/RequireAuth';
import { RequireRole } from './auth/RequireRole';
import { Dashboard } from './routes/Dashboard';
import { Login } from './routes/Login';
import { Projects } from './routes/Projects';
import { Signup } from './routes/Signup';
import { Users } from './routes/Users';

/**
 * The route table as data, so a test can ask which paths are real and which fall
 * through to the catch-all (App.test.tsx). Tasks 12 to 14 add their routes here.
 */
export const appRoutes: RouteObject[] = [
  { path: '/signup', element: <Signup /> },
  { path: '/login', element: <Login /> },
  { path: '/', element: <RequireAuth><Dashboard /></RequireAuth> },
  {
    path: '/settings/projects',
    element: <RequireAuth><RequireRole roles={COMPANY_WIDE_ROLES}><Projects /></RequireRole></RequireAuth>,
  },
  {
    path: '/settings/users',
    element: <RequireAuth><RequireRole roles={COMPANY_WIDE_ROLES}><Users /></RequireRole></RequireAuth>,
  },
  { path: '*', element: <Navigate to="/" replace /> },
];

export function AppRoutes() {
  return useRoutes(appRoutes);
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}
