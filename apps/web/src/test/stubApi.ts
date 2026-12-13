import { vi } from 'vitest';

export interface Reply {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  headers: Headers;
}

export const reply = (status: number, body?: unknown): Reply => ({
  ok: status < 400,
  status,
  json: async () => body,
  headers: new Headers(),
});

/** A 200 file attachment, as the report and card PDF routes answer. */
export const fileReply = (filename: string, type = 'application/pdf'): Reply & { blob: () => Promise<Blob> } => ({
  ok: true,
  status: 200,
  json: async () => { throw new Error('not json'); },
  blob: async () => new Blob(['x'], { type }),
  headers: new Headers({ 'content-disposition': `attachment; filename="${filename}"`, 'content-type': type }),
});

type Handler = Reply | ((init: RequestInit) => Reply | Promise<Reply>);

/**
 * Stubs fetch with per-path handlers. AuthProvider calls /auth/refresh at mount,
 * so it is signed out (401) unless a test says otherwise. A path with no handler
 * fails the test loudly rather than hanging on a real network call.
 *
 * M13-h: the server is up unless a test says otherwise. A request that fails with NETWORK online makes
 * AuthProvider ping /health/live; an unhandled path is a test's loud failure, not an absent server, so
 * the ping answers 200 and the app stays online. A test of a server that is gone stubs the ping too.
 */
export function stubApi(handlers: Record<string, Handler> = {}) {
  const table: Record<string, Handler> = {
    '/auth/refresh': reply(401, { code: 'UNAUTHENTICATED' }),
    '/health/live': reply(200, { status: 'ok' }),
    ...handlers,
  };
  const mock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = Object.keys(table).find((p) => String(url).endsWith(p));
    if (!path) throw new Error(`stubApi: unexpected request to ${String(url)}`);
    const handler = table[path]!;
    return typeof handler === 'function' ? handler(init) : handler;
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

/** Calls made to one path, in order. */
export function callsTo(mock: ReturnType<typeof stubApi>, path: string) {
  return mock.mock.calls.filter(([url]) => String(url).endsWith(path));
}

export function bodyOf(call: unknown[] | undefined): Record<string, unknown> {
  return JSON.parse(((call?.[1] ?? {}) as RequestInit).body as string) as Record<string, unknown>;
}

/** A promise a test settles by hand, to make one request overtake another. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/**
 * Spies on the browser's object-URL pair (jsdom has neither) and on the anchor click that saves the
 * file; `vi.restoreAllMocks()` puts the spies back. `saved` lists the filenames handed to the browser.
 */
export function spyOnSave() {
  const url = URL as unknown as Record<string, unknown>;
  url.createObjectURL ??= () => '';
  url.revokeObjectURL ??= () => undefined;
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  const saved: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
  return { create, revoke, saved };
}
