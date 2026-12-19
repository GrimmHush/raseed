import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { LOCAL_USER_PREFIX } from '../offline/localUserState';

/** A stored value longer than this is dropped: filters are short ids and words, never prose. */
const MAX_STORED_VALUE = 200;

type Stored<K extends string> = Partial<Record<K, string>>;

function readStored<K extends string>(storageKey: string, keys: readonly K[]): Stored<K> | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const out: Stored<K> = {};
    for (const key of keys) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.length <= MAX_STORED_VALUE) out[key] = value;
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

export interface PersistedFilters<K extends string> {
  /** The address's value for each persisted key: `null` when absent, `''` when present and empty. */
  values: Record<K, string | null>;
  set(key: K, value: string | null): void;
  /** Several keys in one address write; `drop` removes other address keys (sort, dir) in that same write. */
  setMany(next: Partial<Record<K, string | null>>, options?: { drop?: readonly string[] }): void;
}

/**
 * A screen's filters, kept in the address and remembered per user per screen (M23, D-192).
 *
 * The address is the source of truth, so a link always wins: stored filters are restored only when the address
 * holds none of `keys`. The restore is synchronous (the first render already carries the stored values, so the
 * screen's first request is the right one) and an effect then writes them into the address once. Only `keys` are
 * stored, never dates. With `enabled: false` (offline) nothing is restored and nothing is written.
 * Pass a module-constant `keys` array (it is an effect dependency).
 *
 * `set` and `setMany` build the next address from the last one this hook wrote or rendered, not from React Router's
 * functional update, so they do not see a write made elsewhere (a screen's own date or sort `setParams`) until the
 * next render. Two writes in one event, one through here and one elsewhere, can therefore undo each other: route every
 * address write a screen makes in one event through one path (`setMany` with `drop` clears dates or sort in the same
 * write).
 */
export function usePersistedFilters<K extends string>(
  screen: string,
  keys: readonly K[],
  options?: { enabled?: boolean },
): PersistedFilters<K> {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const userId = session?.user.id ?? null;
  const enabled = options?.enabled !== false && userId !== null;
  const storageKey = userId === null ? null : `${LOCAL_USER_PREFIX.filters}${userId}.${screen}`;

  const [pending, setPending] = useState<Stored<K> | null>(() =>
    enabled && storageKey !== null && !keys.some((key) => params.has(key)) ? readStored(storageKey, keys) : null,
  );

  const paramsRef = useRef(params);
  paramsRef.current = params;

  useEffect(() => {
    if (pending === null) return;
    setParams(
      (prev) => {
        // The address may have gained a key between the render and this effect: it still wins.
        if (keys.some((key) => prev.has(key))) return prev;
        const next = new URLSearchParams(prev);
        for (const key of keys) {
          const value = pending[key];
          if (value !== undefined) next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
    // Runs once, for the record read on the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The restore is spent once the address carries it; clearing earlier would flash the screen's defaults for a render.
  // It cannot linger: a restored record is never empty, so the effect above always puts a key (even `key=`) in the address.
  useEffect(() => {
    if (pending !== null && keys.some((key) => params.has(key))) setPending(null);
  }, [params, pending, keys]);

  const write = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(paramsRef.current);
      mutate(next);
      paramsRef.current = next;
      setPending(null);
      setParams(next, { replace: true });
      if (!enabled || storageKey === null) return;
      try {
        const record: Record<string, string> = {};
        for (const key of keys) {
          const value = next.get(key);
          if (value !== null) record[key] = value;
        }
        if (Object.keys(record).length === 0) localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, JSON.stringify(record));
      } catch {
        // No storage (private mode, full): the filters still work, they are just not remembered.
      }
    },
    [enabled, storageKey, keys, setParams],
  );

  const values = {} as Record<K, string | null>;
  for (const key of keys) values[key] = params.has(key) ? params.get(key) : (pending?.[key] ?? null);

  const set = useCallback(
    (key: K, value: string | null) => write((next) => (value === null ? next.delete(key) : next.set(key, value))),
    [write],
  );
  const setMany = useCallback(
    (change: Partial<Record<K, string | null>>, opts?: { drop?: readonly string[] }) =>
      write((next) => {
        for (const key of opts?.drop ?? []) next.delete(key);
        for (const key of Object.keys(change) as K[]) {
          const value = change[key];
          if (value === undefined) continue;
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
      }),
    [write],
  );

  return { values, set, setMany };
}
