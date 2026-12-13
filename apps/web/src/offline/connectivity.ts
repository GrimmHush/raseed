/**
 * M13-h: can this device reach the server right now? `navigator.onLine` only says a network is
 * attached; a phone on a captive Wi-Fi, or with the server down, still reads online. The ping is the
 * liveness route (unauthenticated, touches no database), never cached (D-047: the service worker
 * never caches /api, and `no-store` keeps the HTTP cache out of it too).
 *
 * Raw fetch, not `authedFetch`: in offline mode that reconnects first, which is what the ping decides.
 */
const LIVE_PATH = '/api/health/live';

export const PING_TIMEOUT_MS = 4000;

/** True on any 2xx within `timeoutMs`; false on a network error, a timeout or any other status. Never throws. */
export async function pingServer(fetchImpl?: typeof fetch, timeoutMs = PING_TIMEOUT_MS): Promise<boolean> {
  // Looked up at call time, so a stubbed global fetch (tests) is the one used.
  const doFetch = fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A fetch that ignores the abort still loses the race.
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);
  });
  const request = (async () => {
    try {
      const response = await doFetch(LIVE_PATH, { method: 'GET', cache: 'no-store', credentials: 'omit', signal: controller.signal });
      return response.ok;
    } catch {
      return false;
    }
  })();
  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
