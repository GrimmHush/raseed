import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { useWorkOffline } from '../offline/cache';
import { qs } from './queries';

const NONE: readonly string[] = [];

/**
 * M38 (D-242): supplier names already used in the project, for the supplier field to suggest. A help and nothing more:
 * offline, on a failure or while it loads there are none, and nothing says so. Apart from `createApi`, which loads with
 * the app's start and has no room left in its budget.
 */
export function useSupplierNames(projectId: string): readonly string[] {
  const { authedFetch } = useAuth();
  const offline = useWorkOffline();
  const latest = useRef(authedFetch);
  latest.current = authedFetch;
  const [names, setNames] = useState(NONE);
  useEffect(() => {
    setNames(NONE);
    if (!projectId || offline) return;
    let live = true;
    latest.current<{ suppliers: string[] }>(`/movements/suppliers${qs({ projectId })}`).then(
      (found) => { if (live) setNames(found.suppliers); },
      () => undefined,
    );
    return () => { live = false; };
  }, [projectId, offline]);
  return names;
}
