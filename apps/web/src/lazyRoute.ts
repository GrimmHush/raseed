import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/**
 * Set while a reload made for a failed chunk is in flight; a second failure then surfaces instead.
 * Invariant: no lazyRoute renders beneath another lazyRoute, because this one global flag is cleared by any successful
 * route load. Loads that always run before a route's (the boot-time locale chunk) pass `clearsFlag: false`: if they
 * cleared it, a route chunk that is permanently broken would reload forever. So does every lazy component that is not
 * a route (RequireAuth's NeedsConnection, M22): only route loads clear the flag.
 */
export const CHUNK_RELOAD_KEY = 'raseed.chunkReload';

/** A route chunk that failed after the one reload: the error boundary shows errors:chunkLoad for it. */
export class ChunkLoadError extends Error {
  constructor(cause: unknown) {
    super('A route chunk failed to load', { cause });
    this.name = 'ChunkLoadError';
  }
}

/** A seam for the tests: jsdom's location.reload cannot be spied on in place. */
export const chunkReload = { reload: () => window.location.reload() };

function readFlag(): boolean | null {
  try {
    return sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1';
  } catch {
    return null;
  }
}

/**
 * Loads a route module once, picking `exportName` (or the default export). A failed import usually means
 * a deploy replaced the chunk this page knows about, so the page reloads once to fetch the new index. If
 * the flag is already set, or storage is unavailable and the reload could not be counted, the failure is
 * thrown as a ChunkLoadError instead, so the page can never reload in a loop. A successful load clears the flag,
 * unless `clearsFlag` is false (see CHUNK_RELOAD_KEY).
 */
export async function loadOnce<T>(
  load: () => Promise<{ default: T } | Record<string, T>>,
  exportName?: string,
  { clearsFlag = true }: { clearsFlag?: boolean } = {},
): Promise<{ default: T }> {
  let module: { default: T } | Record<string, T>;
  try {
    module = await load();
  } catch (error) {
    if (readFlag() === false) {
      try {
        sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
        chunkReload.reload();
        // Never settles: the page is going away, and the error boundary must not flash before it does.
        return new Promise<never>(() => {});
      } catch {
        // Storage refused the write: the reload could not be counted, so do not make it.
      }
    }
    throw new ChunkLoadError(error);
  }
  if (clearsFlag) {
    try {
      sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    } catch {
      // Nothing to clear without storage.
    }
  }
  const picked = exportName === undefined ? (module as { default: T }).default : (module as Record<string, T>)[exportName];
  if (picked === undefined) throw new Error(`The route module has no export ${exportName ?? 'default'}`);
  return { default: picked };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound React.lazy itself uses
type AnyComponent = ComponentType<any>;
type LazyRoute<T extends AnyComponent> = LazyExoticComponent<T> & { preload: () => Promise<unknown> };

/**
 * A lazy route component that reloads once on a failed chunk (loadOnce). `preload` fetches the chunk with no
 * reload, and a route whose chunk is already here renders at once, without a frame of its fallback (M33): React reads a
 * thenable that answers synchronously as a loaded component. The named form checks `exportName` against the module, which may export more than the component.
 * `options.clearsFlag` is passed to loadOnce: false for a lazy component that is not a route (see CHUNK_RELOAD_KEY).
 */
export function lazyRoute<T extends AnyComponent>(load: () => Promise<{ default: T }>): LazyRoute<T>;
export function lazyRoute<M, K extends keyof M & string>(
  load: () => Promise<M>,
  exportName: K,
  options?: { clearsFlag?: boolean },
): LazyRoute<M[K] extends AnyComponent ? M[K] : never>;
export function lazyRoute(
  load: () => Promise<Record<string, AnyComponent>>,
  exportName?: string,
  options?: { clearsFlag?: boolean },
): LazyRoute<AnyComponent> {
  let ready: { default: AnyComponent } | undefined;
  const now = { then: (resolve: (module: { default: AnyComponent }) => void) => resolve(ready!) } as Promise<{ default: AnyComponent }>;
  const preload = async () => {
    const module = await load();
    const component = module[exportName ?? 'default'];
    if (component) ready = { default: component };
    return module;
  };
  return Object.assign(lazy(() => (ready ? now : loadOnce(load, exportName, options))), { preload });
}
