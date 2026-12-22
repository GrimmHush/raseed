import { createHmac, timingSafeEqual } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import {
  mpesaPhoneRequired,
  outcomeReason,
  paymentRequestDeclined,
  providerUnavailable,
  webhookSignatureInvalid,
  type InitiateRequest,
  type InitiateResult,
  type ParsedWebhook,
  type PaymentProvider,
  type ProviderTransaction,
  type VerifyResult,
  wholeNumber,
} from './payment-provider';

/*
 * D-052 / Ruling M6-f / amendment A6: the Paystack adapter, written from Paystack's public docs
 * (read 2026-12-04; most paystack.com/docs pages answered 403 to automated fetches, so the rest was
 * read from the OLDER docs-v2 site and from Paystack's snippet repository, which the current docs
 * render. Facts only on docs-v2 (initialize parameters, retry schedule, source IPs, test number) are
 * unconfirmed against the current pages; where docs-v2 and the snippet repository disagree (its
 * webhook sample hashes JSON.stringify(req.body) and compares with ==), the snippet repository wins):
 *   - https://paystack.com/docs/api/ (base URL https://api.paystack.co; amounts in the currency's
 *     subunit, x100; KES subunit "Cent", minimum Ksh. 3.00; {status, message, data} envelope)
 *   - https://paystack.com/docs/api/charge/ (POST /charge, Bearer SECRET_KEY; mobile_money
 *     { phone, provider } with provider one of mtn | atl | vod | mpesa | orange | wave |
 *     mpesa_offline | mptill; response statuses success, send_otp, send_pin, pending, pay_offline...)
 *   - https://docs-v2.paystack.com/docs/api/transaction/ (POST /transaction/initialize: amount,
 *     email, currency, reference, callback_url, channels ["card", ...] -> data.authorization_url;
 *     transaction ids are unsigned 64-bit)
 *   - https://paystack.com/docs/v2/raw/ke/payments/channels/mpesa.md (Kenya M-PESA: KES, phone with
 *     country code, "0722000000 should be sent as +254722000000"; STK push answers
 *     data.status pay_offline; 180 s to approve; wait for charge.success)
 *   - https://paystack.com/docs/v2/raw/ke/payments/channels/mobile-money.md (charge.success with
 *     data.channel "mobile_money")
 *   - https://docs-v2.paystack.com/docs/payments/webhooks/ (x-paystack-signature: HMAC SHA512 of the
 *     payload with the secret key; retries for 72 h without a 200; source IPs 52.31.139.75,
 *     52.49.173.169, 52.214.14.220)
 *   - https://docs-v2.paystack.com/docs/payments/test-payments/ (test M-Pesa number +254 710 000 000,
 *     no PIN/OTP; test keys select the test environment on the same base URL)
 *   - https://github.com/PaystackOSS/doc-code-snippets (src/api/transactions/initialize,
 *     src/api/charges/create, src/doc/payments/payment-methods/mobile-*, src/doc/payments/webhooks/*;
 *     the 2026-11-02 verifying-transaction snippet compares x-paystack-signature over the RAW body,
 *     /^[0-9a-f]{128}$/, timingSafeEqual). Fixtures: __fixtures__/paystack-*.json (response and event
 *     values verbatim from the snippet repository, re-indented; the two request bodies composed).
 * Unverified against a live sandbox: there is no merchant account yet (HANDOVER Q4).
 *
 * M15 Task 7 (C21, P-d, D-123), read 2026-12-14 (paystack.com/docs answered 403 again; docs-v2 read):
 *   - https://docs-v2.paystack.com/docs/api/transaction/ (GET /transaction/verify/:reference -> data.status,
 *     data.gateway_response, data.reference, data.amount; GET /transaction with perPage (default 50), page, from, to
 *     (datetime), status failed | success | abandoned -> data[] and meta { total, skipped, perPage, page, pageCount })
 *   - https://docs-v2.paystack.com/docs/payments/webhooks/ (the event list: charge.success is the only charge event;
 *     no failed-charge event is documented, so the webhook still reads charge.success alone)
 *   The verify body for a failed M-Pesa push (__fixtures__/paystack-verify-failed-mpesa.json) is composed, not a docs
 *   sample: the docs show only a successful verify.
 */

/** Paystack's webhook signature header: hex HMAC-SHA512 of the raw body keyed with the secret key. */
export const PAYSTACK_SIGNATURE_HEADER = 'x-paystack-signature';
const BASE_URL = 'https://api.paystack.co';
const DEFAULT_TIMEOUT_MS = 10_000;
const SIGNATURE_SHAPE = /^[0-9a-f]{128}$/i;
/** payment_events.eventId is VARCHAR(100). */
const EVENT_ID_MAX = 100;

/** The HTTP function the adapter calls: global `fetch` by default, injected in tests. */
export type PaystackFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Charge statuses that mean the STK prompt is on its way or done; the webhook confirms payment. */
const STK_STATUSES = new Set(['pay_offline', 'pending', 'success']);

const envelopeSchema = z.object({ status: z.boolean(), message: z.string().optional(), data: z.unknown().optional() });
const initializeDataSchema = z.object({ authorization_url: z.string().url().startsWith('https://') });
const chargeDataSchema = z.object({
  status: z.string(),
  message: z.string().nullish().catch(null),
  gateway_response: z.string().nullish().catch(null),
});

/** What a refused envelope's `data` may say about the cause (read leniently: any field may be absent or odd). */
const refusalDataSchema = z
  .object({
    gateway_response: z.string().nullish().catch(null),
    message: z.string().nullish().catch(null),
    status: z.string().nullish().catch(null),
  })
  .catch({ gateway_response: null, message: null, status: null });

/**
 * A refusal's text: the envelope's message, then the cause Paystack puts in `data` (production, 2026-12-22: a failed
 * M-Pesa charge answers 400 "Charge attempted" with the cause in `data.gateway_response` or `data.message`, or only
 * `data.status`).
 */
function refusalText(envelope: { message?: string; data?: unknown }): string | null {
  const data = refusalDataSchema.parse(envelope.data ?? {});
  const cause = data.gateway_response || data.message || (data.status ? `status ${data.status}` : null);
  return [envelope.message, cause].filter((part) => part && part.trim()).join(': ') || null;
}

/** The longest refusal text a log line keeps. */
const REFUSAL_TEXT_MAX = 120;

/**
 * Paystack's own words for a refusal, for the log line only (never the client): whitespace collapsed, any run of six or
 * more digits after its first three masked (a phone or card number Paystack may echo), cut to REFUSAL_TEXT_MAX.
 * `reason=none` when it said nothing.
 */
function refusalReason(text: string | null | undefined): string {
  const clean = (text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(\d{3})\d{3,}/g, '$1…')
    .replace(/"/g, "'")
    .slice(0, REFUSAL_TEXT_MAX);
  return clean ? `reason="${clean}"` : 'reason=none';
}
/** The parts of a transaction (verify, or a list entry) the app reads. */
const transactionSchema = z.object({
  status: z.string(),
  reference: z.string().min(1).max(100),
  amount: z.number().nonnegative(),
  currency: z.string().max(10).nullish(),
  gateway_response: z.string().nullish(),
  // Read leniently: a list must not fail on one odd date (an unreadable one is null).
  paid_at: z.string().nullish(),
});

/** Whether an unparsed list entry carries one of this app's references (`rsd_…`, D-052). */
function isOurReference(entry: unknown): boolean {
  const ref = typeof entry === 'object' && entry !== null ? (entry as { reference?: unknown }).reference : undefined;
  return typeof ref === 'string' && ref.startsWith('rsd_');
}

// pageCount may be missing only on a quiet day's empty first page (total 0); listTransactions refuses it anywhere else.
const listMetaSchema = z
  .object({ pageCount: wholeNumber().nonnegative().optional(), total: wholeNumber().nonnegative().optional() })
  .passthrough()
  .refine((m) => m.pageCount !== undefined || m.total === 0);
/** perPage for the list call; and a stop, so a provider that keeps answering pages cannot loop the job forever. */
const LIST_PER_PAGE = 100;
const LIST_MAX_PAGES = 50;

/**
 * Paystack's transaction status for a list (the reconcile job reads old rows): failed and abandoned ended unpaid;
 * success; reversed (refunded, M15 Task 8 fix round 1); anything else pending.
 */
function transactionStatus(status: string): ProviderTransaction['status'] {
  if (status === 'success') return 'SUCCESS';
  if (status === 'failed' || status === 'abandoned') return 'FAILED';
  if (status === 'reversed') return 'REVERSED';
  return 'PENDING';
}

/**
 * The same for verify (fix round 1): `abandoned` stays ABANDONED, since an M-Pesa push may still be on the phone; the
 * caller counts it as failed only past the approval window. `reversed` reads PENDING there, as before: a refund is not
 * a failed push, and only the webhook pays.
 */
function verifyStatus(status: string): VerifyResult['status'] {
  if (status === 'abandoned') return 'ABANDONED';
  const mapped = transactionStatus(status);
  return mapped === 'REVERSED' ? 'PENDING' : mapped;
}

/**
 * The parts of `charge.success` the app reads. `id` is the transaction id (Paystack: unsigned 64-bit,
 * so it may arrive as a number past 2^53 or as a string); `paid_at` is snake case, and the samples also
 * carry `paidAt`.
 */
const chargeSuccessSchema = z.object({
  event: z.literal('charge.success'),
  data: z.object({
    id: z.union([wholeNumber().nonnegative(), z.string().regex(/^\d{1,20}$/)]),
    reference: z.string().min(1).max(100),
    // Positive: a zero amount would reach payments_amount_positive and 500 on every retry for 72 h.
    amount: wholeNumber().positive(),
    currency: z.string().min(1).max(10),
    status: z.string().min(1).max(30),
    channel: z.string().max(30).nullish(),
    paid_at: z.string().datetime().nullish(),
    paidAt: z.string().datetime().nullish(),
  }),
});

/**
 * Kenyan numbers in Paystack's preferred form (`+254…`): `07…`/`01…` and bare 9-digit numbers get the
 * country code, `254…` gets the `+`. Spaces are dropped. A number already starting with `+` is kept.
 */
export function toPaystackPhone(phone: string): string {
  const digits = phone.replace(/\s+/g, '');
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('254')) return `+${digits}`;
  if (digits.startsWith('0')) return `+254${digits.slice(1)}`;
  if (digits.length === 9) return `+254${digits}`;
  return `+${digits}`;
}

/**
 * D-052, Task 5c: `PAYMENT_PROVIDER=paystack` with `PAYSTACK_SECRET_KEY`.
 * - CARD: `POST /transaction/initialize` (KES, amount x100, `channels: ['card']`, `callback_url`) and
 *   REDIRECT to `authorization_url`.
 * - MPESA: `POST /charge` with `mobile_money: { phone, provider: 'mpesa' }`; `pay_offline`, `pending`
 *   and an immediate `success` are STK_SENT. Payment is only ever taken from the signed webhook.
 * - Errors: transport failure, timeout (10 s, AbortController), 5xx, 429, 401/403 (our key), a body
 *   that is not the envelope, or a missing `authorization_url` -> 503 PAYMENT_PROVIDER_UNAVAILABLE;
 *   any other 4xx, `status: false`, a `failed` charge or a status needing a step this app does not
 *   support (send_otp, send_pin, open_url...) -> 422 PAYMENT_REQUEST_DECLINED.
 * - Webhook: `x-paystack-signature` verified over the raw bytes; `charge.success` parsed, every other
 *   event null. The event id is `charge.success:<data.id>:<data.reference>`, cut to 100 characters.
 * Logs carry the path, the HTTP status, the charge status, the reference and, on a refusal, Paystack's own message
 * (`refusalReason`: digits masked, cut to 120): never the key or a body.
 */
export class PaystackPaymentProvider implements PaymentProvider {
  readonly id = 'paystack' as const;
  readonly requiresEmail = true;
  readonly requiresMpesaPhone = true;
  readonly timeoutMs: number;
  private readonly logger = new Logger('PaystackPaymentProvider');
  private readonly fetchFn: PaystackFetch;

  constructor(
    private readonly secretKey: string,
    opts: { fetch?: PaystackFetch; timeoutMs?: number } = {},
  ) {
    // Resolved per call, so a test that replaces global fetch after the app is built is still seen.
    this.fetchFn = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async initiate(req: InitiateRequest): Promise<InitiateResult> {
    const base = { email: req.email, amount: req.amountKes * 100, currency: 'KES', reference: req.reference };
    if (req.method === 'MPESA') {
      if (!req.phone) throw mpesaPhoneRequired();
      const data = await this.post('/charge', { ...base, mobile_money: { phone: toPaystackPhone(req.phone), provider: 'mpesa' } }, req.reference);
      const charge = chargeDataSchema.safeParse(data);
      if (!charge.success) throw this.unavailable('/charge', req.reference, 'no charge status');
      if (STK_STATUSES.has(charge.data.status)) return { kind: 'STK_SENT' };
      const said = charge.data.gateway_response ?? charge.data.message;
      this.logger.warn(`paystack /charge declined: ref=${req.reference} chargeStatus=${charge.data.status} ${refusalReason(said)}`);
      throw paymentRequestDeclined();
    }
    const data = await this.post('/transaction/initialize', { ...base, callback_url: req.callbackUrl, channels: ['card'] }, req.reference);
    const init = initializeDataSchema.safeParse(data);
    if (!init.success) throw this.unavailable('/transaction/initialize', req.reference, 'no authorization_url');
    return { kind: 'REDIRECT', url: init.data.authorization_url };
  }

  /**
   * M15 (C21, P-d): `GET /transaction/verify/:reference`. failed -> FAILED and abandoned -> ABANDONED, with
   * `gateway_response` (cut to 60),
   * success -> SUCCESS (information only), anything else -> PENDING. A reference Paystack refuses (4xx, `status: false`)
   * is PENDING: the push may not be recorded yet. Unreachable, 5xx, 429, our key refused or an unreadable body:
   * 503 PAYMENT_PROVIDER_UNAVAILABLE (the caller answers PENDING).
   */
  async verifyTransaction(reference: string): Promise<VerifyResult> {
    const path = `/transaction/verify/${encodeURIComponent(reference)}`;
    let data: unknown;
    try {
      data = await this.request('GET', path, undefined, reference);
    } catch (error) {
      if (error instanceof DomainException && error.code === ERROR_CODES.PAYMENT_REQUEST_DECLINED) return { status: 'PENDING', reason: null };
      throw error;
    }
    const tx = transactionSchema.safeParse(data);
    if (!tx.success) throw this.unavailable(path, reference, 'no transaction');
    const status = verifyStatus(tx.data.status);
    this.logger.log(`paystack verify: ref=${reference} txStatus=${tx.data.status}`);
    return { status, reason: status === 'FAILED' || status === 'ABANDONED' ? outcomeReason(tx.data.gateway_response) : null };
  }

  /**
   * M15 (C14): `GET /transaction?from&to&perPage=100&page=n`, every page (stops at `meta.pageCount`, or 50 pages). Any
   * refusal or failure is 503 PAYMENT_PROVIDER_UNAVAILABLE: a partial list must never read as complete. So is an
   * unreadable `meta` (without pageCount there is no telling whether more pages follow), and an empty page before the
   * last (Task 8 fix round 1: only page 1 with `meta.total` 0, or a page at or past `pageCount`, ends the list empty).
   * One entry that does not parse (a reference over 100 characters, say) is skipped and counted in a warning, not a 503:
   * a single odd transaction of another integration must not fail every daily run. An entry whose reference starts
   * `rsd_` (this app's, D-052) that does not parse is a 503 instead (T8 minor): skipping it could hide our own payment.
   * A quiet day's empty first page may omit `pageCount` when `total` is 0 (T8 minor; to confirm in the sandbox run).
   */
  async listTransactions(from: Date, to: Date): Promise<ProviderTransaction[]> {
    const out: ProviderTransaction[] = [];
    for (let page = 1; page <= LIST_MAX_PAGES; page++) {
      const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), perPage: String(LIST_PER_PAGE), page: String(page) });
      const path = `/transaction?${query.toString()}`;
      let envelope: z.infer<typeof envelopeSchema> & { meta?: unknown };
      try {
        envelope = await this.request('GET', path, undefined, `list page ${page}`, { whole: true });
      } catch (error) {
        if (error instanceof DomainException && error.code === ERROR_CODES.PAYMENT_REQUEST_DECLINED) throw this.unavailable('/transaction', `list page ${page}`, 'refused');
        throw error;
      }
      const entries = z.array(z.unknown()).safeParse(envelope.data);
      if (!entries.success) throw this.unavailable('/transaction', `list page ${page}`, 'unreadable list');
      const meta = listMetaSchema.safeParse(envelope.meta);
      if (!meta.success) throw this.unavailable('/transaction', `list page ${page}`, 'unreadable meta');
      if (entries.data.length === 0) {
        if ((page === 1 && meta.data.total === 0) || (meta.data.pageCount !== undefined && page >= meta.data.pageCount)) return out;
        throw this.unavailable('/transaction', `list page ${page}`, `empty page of ${meta.data.pageCount ?? 'unknown'}`);
      }
      // Entries with no pageCount: no telling whether more pages follow.
      const pageCount = meta.data.pageCount;
      if (pageCount === undefined) throw this.unavailable('/transaction', `list page ${page}`, 'unreadable meta');
      let skipped = 0;
      for (const entry of entries.data) {
        const parsed = transactionSchema.safeParse(entry);
        if (!parsed.success) {
          // One of OUR references that does not parse cannot be skipped: it may be a payment this app started.
          if (isOurReference(entry)) throw this.unavailable('/transaction', `list page ${page}`, 'unreadable entry with an rsd_ reference');
          skipped += 1;
          continue;
        }
        const tx = parsed.data;
        out.push({
          reference: tx.reference,
          status: transactionStatus(tx.status),
          amountKes: tx.amount / 100,
          currency: tx.currency ?? 'KES',
          paidAt: tx.paid_at && !Number.isNaN(Date.parse(tx.paid_at)) ? new Date(tx.paid_at) : null,
          reason: outcomeReason(tx.gateway_response),
        });
      }
      if (skipped > 0) this.logger.warn(`paystack list page ${page}: skipped ${skipped} unreadable entries`);
      if (page >= pageCount) return out;
    }
    throw this.unavailable('/transaction', 'list', `more than ${LIST_MAX_PAGES} pages`);
  }

  /** POSTs `body` and returns the envelope's `data`, mapping every failure to a DomainException. */
  private post(path: string, body: Record<string, unknown>, reference: string): Promise<unknown> {
    return this.request('POST', path, body, reference);
  }

  /**
   * One call: the envelope's `data` (or, with `whole`, the envelope itself, for the list's `meta`), mapping every
   * failure to a DomainException as `initiate` always has.
   */
  private request(method: 'GET' | 'POST', path: string, body: Record<string, unknown> | undefined, reference: string): Promise<unknown>;
  private request(
    method: 'GET' | 'POST',
    path: string,
    body: Record<string, unknown> | undefined,
    reference: string,
    opts: { whole: true },
  ): Promise<z.infer<typeof envelopeSchema> & { meta?: unknown }>;
  private async request(
    method: 'GET' | 'POST',
    path: string,
    body: Record<string, unknown> | undefined,
    reference: string,
    opts: { whole?: boolean } = {},
  ): Promise<unknown> {
    const controller = new AbortController();
    // The timer covers reading the body too: a server that sends headers and then stalls is cut off.
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let res: Response;
      let text: string;
      try {
        res = await this.fetchFn(`${BASE_URL}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.secretKey}`,
            Accept: 'application/json',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal: controller.signal,
        });
        text = await res.text();
      } catch (error) {
        const reason = controller.signal.aborted ? `timeout after ${this.timeoutMs} ms` : `transport ${error instanceof Error ? error.name : 'error'}`;
        throw this.unavailable(path, reference, reason);
      }
      if (res.status >= 500 || res.status === 429 || res.status === 401 || res.status === 403) {
        throw this.unavailable(path, reference, `http ${res.status}`);
      }
      let envelope: z.infer<typeof envelopeSchema> & { meta?: unknown };
      try {
        const json: unknown = JSON.parse(text);
        const parsed = envelopeSchema.safeParse(json);
        if (!parsed.success) throw new Error('not the envelope');
        envelope = { ...parsed.data, meta: (json as { meta?: unknown }).meta };
      } catch {
        throw this.unavailable(path, reference, `http ${res.status}, unreadable body`);
      }
      if (res.status >= 400 || !envelope.status) {
        this.logger.warn(`paystack ${path} declined: ref=${reference} http=${res.status} ${refusalReason(refusalText(envelope))}`);
        throw paymentRequestDeclined();
      }
      return opts.whole ? envelope : envelope.data;
    } finally {
      clearTimeout(timer);
    }
  }

  private unavailable(path: string, reference: string, reason: string) {
    this.logger.warn(`paystack ${path} unavailable: ref=${reference} ${reason}`);
    return providerUnavailable();
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string | undefined>): ParsedWebhook | null {
    const given = headers[PAYSTACK_SIGNATURE_HEADER];
    // The shape check first: Buffer.from(hex) silently drops an odd trailing digit or a non-hex tail,
    // and timingSafeEqual throws on unequal lengths. Either is a bad signature (401), not a 500.
    if (!given || !SIGNATURE_SHAPE.test(given)) throw webhookSignatureInvalid();
    const expected = createHmac('sha512', this.secretKey).update(rawBody).digest();
    const actual = Buffer.from(given, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw webhookSignatureInvalid();

    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null; // signed but unreadable: ignorable, never applied
    }
    const event = chargeSuccessSchema.safeParse(json);
    if (!event.success) return null; // another event type, or a charge.success missing what the app needs
    const data = event.data.data;
    // Invoices are whole shillings: an amount that is not a multiple of 100 cents is never rounded into one.
    if (data.amount % 100 !== 0) return null;
    const paidAt = data.paid_at ?? data.paidAt;
    if (!paidAt) return null;
    return {
      // No top-level event id: the transaction id names the payment, and the reference (unique per
      // Paystack transaction) keeps it unique even if a 64-bit id lost digits in JSON.parse. Cut to the
      // column's 100: the id (at most 20 digits) always survives whole, and 64+ reference characters.
      eventId: `charge.success:${String(data.id)}:${data.reference}`.slice(0, EVENT_ID_MAX),
      reference: data.reference,
      amountKes: data.amount / 100,
      currency: data.currency,
      paid: data.status === 'success',
      method: data.channel === 'mobile_money' ? 'MPESA' : 'CARD',
      paidAt: new Date(paidAt),
    };
  }
}
