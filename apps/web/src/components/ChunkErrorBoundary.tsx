import { Component, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { ChunkLoadError } from '../lazyRoute';
import { reportError } from '../observability/sentry';
import { Button } from './ui/Button';

/** What a route chunk that failed after its one reload shows (lazyRoute). */
function ChunkLoadFailed() {
  const { t } = useTranslation(['errors', 'common']);
  return (
    <main className="flex min-h-screen items-center justify-center bg-surface p-4">
      <div role="alert" className="max-w-md space-y-4 text-center">
        <p className="text-ink">{t('errors:chunkLoad')}</p>
        {/* A full reload: React.lazy keeps the rejected load, so re-rendering would fail the same way. */}
        <Button onClick={() => window.location.reload()}>{t('common:update.reload')}</Button>
      </div>
    </main>
  );
}

interface BoundaryState {
  error: unknown;
  pathname: string;
}

class Boundary extends Component<{ pathname: string; children: ReactNode }, BoundaryState> {
  override state: BoundaryState = { error: null, pathname: this.props.pathname };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  static getDerivedStateFromProps(props: { pathname: string }, state: BoundaryState) {
    // Navigating away clears the failure, so the next screen can render.
    return props.pathname === state.pathname ? null : { error: null, pathname: props.pathname };
  }

  override componentDidCatch(error: unknown) {
    // A chunk that still fails after the reload may be a module that throws while it evaluates, a real bug: report
    // what the import rejected with. Offline, a failed fetch is expected and is not reported.
    if (error instanceof ChunkLoadError && navigator.onLine !== false) reportError(error.cause ?? error);
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    // Any other error is not ours to explain: rethrown, it reaches the next boundary up as before.
    if (!(error instanceof ChunkLoadError)) throw error;
    return <ChunkLoadFailed />;
  }
}

/** Catches a route chunk that failed to load after lazyRoute's one reload, and offers a Reload. */
export function ChunkErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary pathname={pathname}>{children}</Boundary>;
}
