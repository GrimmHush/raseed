import { EmailSendError, type EmailMessage, type EmailProvider } from './email-provider';

/*
 * M8 Task 11: Resend's send-email endpoint, `POST https://api.resend.com/emails` with
 * `Authorization: Bearer <RESEND_API_KEY>` and a JSON body `{ from, to, subject, html, text }`; a 2xx
 * answer means the message was accepted. `from` must be on a domain verified in Resend (SPF and DKIM
 * records; docs/DEPLOY-RAILWAY.md).
 */
const ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_TIMEOUT_MS = 10_000;

/** The HTTP function the adapter calls: global `fetch` by default, injected in tests. */
export type ResendFetch = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Errors name the HTTP status or the transport failure only: never the key, the recipient or the body,
 * because a reset email's body holds a live link and the caller logs the error.
 */
export class ResendEmailProvider implements EmailProvider {
  readonly timeoutMs: number;
  private readonly fetchFn: ResendFetch;

  constructor(
    private readonly apiKey: string,
    private readonly from: string,
    opts: { fetch?: ResendFetch; timeoutMs?: number } = {},
  ) {
    // Resolved per call, so a test that replaces global fetch after the app is built is still seen.
    this.fetchFn = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async send(msg: EmailMessage): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchFn(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(msg.idempotencyKey ? { 'Idempotency-Key': msg.idempotencyKey } : {}),
        },
        body: JSON.stringify({ from: this.from, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text }),
        signal: controller.signal,
      });
      // Drain the body so the connection is released; its content is not needed (and not logged).
      await res.text().catch(() => undefined);
    } catch (error) {
      const reason = controller.signal.aborted ? `timeout after ${this.timeoutMs} ms` : `transport ${error instanceof Error ? error.name : 'error'}`;
      throw new Error(`resend: send failed (${reason})`);
    } finally {
      clearTimeout(timer);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new EmailSendError(`resend: send refused (http ${res.status})`, res.status, retryAfterMs(res.headers.get('retry-after')));
    }
  }
}

/** `Retry-After` given as whole seconds, in milliseconds; null when absent or in any other form (an HTTP date). */
function retryAfterMs(header: string | null): number | null {
  if (header === null || !/^\d{1,6}$/.test(header.trim())) return null;
  return Number(header.trim()) * 1_000;
}
