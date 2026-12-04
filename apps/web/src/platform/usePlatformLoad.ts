import { useCallback, useEffect, useState } from 'react';
import { useErrorText } from '../auth/formErrors';
import { platformFetch } from './platformClient';

/** GET a platform path; `reload` reads it again (after a write). `error` is translated text. */
export function usePlatformLoad<T>(path: string) {
  const { forError } = useErrorText();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    platformFetch<T>(path)
      .then((value) => { if (live) { setData(value); setError(null); } })
      .catch((failure: unknown) => { if (live) setError(forError(failure)); });
    return () => { live = false; };
  }, [path, tick, forError]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, reload };
}
