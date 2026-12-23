import { CLIENT_LEVEL } from '@raseed/shared';
import { z } from 'zod';
import { paddleProblems, parsePaddleProducts } from './paddle-env';

/** A variable set to nothing counts as unset. */
const emptyToUndefined = (v: unknown): unknown => (v === '' ? undefined : v);

/** `user@domain` or `Display Name <user@domain>`: the two forms Resend's `from` accepts. */
function isSenderAddress(value: string): boolean {
  const email = z.string().email();
  const named = /^[^<>]+<([^<>\s]+)>$/.exec(value.trim());
  return email.safeParse(named ? named[1] : value.trim()).success;
}

const SENTRY_DSN_MESSAGE = 'must look like https://<public-key>@<host>/<project-id>';
const SENTRY_EU_HOST = '.ingest.de.sentry.io';
const SENTRY_EU_MESSAGE = `must be an EU-region DSN (host *${SENTRY_EU_HOST}): events may only go to Sentry's EU region (D-079)`;

/**
 * A Sentry DSN: http(s), a public key as the user, a host, and a project id path; and the host is Sentry's
 * EU ingest (Global Constraints, D-079: the pilot's data stays under GDPR-grade terms, and the web CSP
 * allows only that host). Never echoed: it is a credential.
 */
function checkSentryDsn(value: string, ctx: z.RefinementCtx): void {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    url = undefined;
  }
  const wellFormed =
    url !== undefined && (url.protocol === 'https:' || url.protocol === 'http:') && url.username !== '' && url.hostname !== '' && /^\/(?:.+\/)?\d+$/.test(url.pathname);
  if (!wellFormed) ctx.addIssue({ code: z.ZodIssueCode.custom, message: SENTRY_DSN_MESSAGE });
  else if (!url!.hostname.endsWith(SENTRY_EU_HOST)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: SENTRY_EU_MESSAGE });
}

const BETTERSTACK_URL_MESSAGE = 'must be an https:// URL with no user, password, query or hash (the ingesting host of the Better Stack source)';

/**
 * M20 (D-188): Better Stack's ingest URL. https only (a bearer token rides on it), no credentials, query or hash; a path
 * is allowed (their docs post to `/`, and do not rule one out). Never echoed. `?` and `#` are tested on the raw string:
 * a bare trailing `?` leaves `url.search` empty.
 */
function checkBetterStackUrl(value: string, ctx: z.RefinementCtx): void {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    url = undefined;
  }
  const ok = url !== undefined && url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '' && !/[?#]/.test(value);
  if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: BETTERSTACK_URL_MESSAGE });
}

/**
 * The argon2id cost (M14-a, docs/DECISIONS.md D-113). The defaults are OWASP's minimum profile (19 MiB, 2 passes)
 * and are also the floor: a lower value is refused at boot. Raising either is an env change; every password hashed
 * after it uses the new cost, and an older hash is upgraded at the user's next successful sign-in
 * (`PasswordService.needsRehash`). The memory cap (256 MiB) keeps a typo from exhausting the box: every concurrent
 * sign-in holds this much memory while it hashes.
 */
export const ARGON2_MIN_MEMORY_KIB = 19_456;
export const ARGON2_MIN_TIME_COST = 2;
const argon2Fields = {
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(ARGON2_MIN_MEMORY_KIB).max(262_144).default(ARGON2_MIN_MEMORY_KIB),
  ARGON2_TIME_COST: z.coerce.number().int().min(ARGON2_MIN_TIME_COST).max(10).default(ARGON2_MIN_TIME_COST),
};
const argon2Schema = z.object(argon2Fields);
export type Argon2Params = z.infer<typeof argon2Schema>;

/**
 * Only the argon2 parameters, for `PasswordService`, which the operator CLIs construct without the rest of the API's
 * environment. Boot validates the same fields as part of `envSchema`, so the API never starts on a bad value.
 */
export function argon2Params(source: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): Argon2Params {
  const result = argon2Schema.safeParse({ ARGON2_MEMORY_KIB: source.ARGON2_MEMORY_KIB, ARGON2_TIME_COST: source.ARGON2_TIME_COST });
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
}

const envObject = z.object({
    ...argon2Fields,

    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),

    /**
     * Log level of the structured request/error logs (M9). Unset means `info`, or `silent` under
     * NODE_ENV=test so the suites stay quiet; resolved in `buildPinoHttpOptions`.
     */
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),

    /**
     * Error tracking (M9, checklist 16). Unset (or empty): off, and production boot is unaffected. A
     * DSN is `https://<public-key>@<host>/<project-id>`, and the host must be the EU ingest
     * (*.ingest.de.sentry.io); any other host is refused at boot (D-079).
     */
    SENTRY_DSN: z.preprocess((v) => (v === '' ? undefined : v), z.string().superRefine(checkSentryDsn).optional()),
    /** The Sentry environment tag. Unset: NODE_ENV. */
    SENTRY_ENVIRONMENT: z.preprocess((v) => (v === '' ? undefined : v), z.string().max(64).optional()),
    /** The release Sentry groups errors under. Railway sets it to the deployed commit; unset: `dev`. */
    RAILWAY_GIT_COMMIT_SHA: z.preprocess((v) => (v === '' ? undefined : v), z.string().max(64).optional()),

    /**
     * M20 (checklist 16, D-188): log shipping to Better Stack Logs. Both set: the API sends a copy of every log line to
     * the source (`common/logging/log-shipper.ts`); both unset (or empty): off, stdout only. One without the other is
     * refused at boot. The URL is the source's ingesting host, https; the token is the source token, a secret, never
     * logged or echoed.
     */
    BETTERSTACK_LOGS_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().superRefine(checkBetterStackUrl).optional()),
    BETTERSTACK_LOGS_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\S+$/, 'must have no whitespace').optional()),

    /**
     * Number of reverse-proxy hops whose X-Forwarded-For to trust (Express
     * `trust proxy`). Digits only: a bare 'true' would trust every hop and let a
     * client choose the IP recorded in the audit log, so it is rejected at boot.
     * 0 = trust nothing (req.ip is the socket address).
     */
    TRUST_PROXY: z
      .string()
      // abort: zod 3 made a failed check before a transform fatal, so the cross-key superRefine below did not run.
      .regex(/^\d+$/, { message: 'TRUST_PROXY must be a non-negative integer hop count (e.g. 0 or 1), not a boolean', abort: true })
      .default('0')
      .transform(Number),

    DATABASE_URL: z.string().min(1),
    MIGRATION_DATABASE_URL: z.string().min(1),
    AUTH_DATABASE_URL: z.string().min(1),
    /**
     * The platform connection (raseed_platform, D-055): payment webhooks and the platform-admin
     * console. Reads companies/subscriptions/invoices/payments/payment_attempts across tenants and
     * writes only the platform-global payment_events and platform_admins. The boot guard checks it
     * like the other two.
     */
    PLATFORM_DATABASE_URL: z.string().min(1),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
    JWT_REFRESH_TTL: z.coerce.number().int().positive().default(2_592_000),
    /**
     * The platform-admin console's access-token secret (D-053). Its own realm: tokens carry
     * `aud: 'raseed-platform'` and live one hour, with no refresh. It must differ from both tenant
     * secrets (refined below), so a tenant token can never verify as a platform token or the reverse.
     */
    PLATFORM_JWT_SECRET: z.string().min(32, 'PLATFORM_JWT_SECRET must be at least 32 characters'),
    /**
     * M10 gap 7 (Ruling R3): the AES-256-GCM key that encrypts platform admins' TOTP secrets at rest
     * (src/common/mfa/mfa-crypto.ts): base64 of exactly 32 bytes. Required at boot only when
     * NODE_ENV=production (`productionProblems`). Elsewhere it is optional and the MFA operations
     * refuse when it is absent. Losing or rotating it means every admin re-enrols
     * (docs/runbooks/credential-rotation.md).
     */
    PLATFORM_MFA_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    /**
     * M14 (O1, Ruling M14-g, D-110): the AES-256-GCM key for tenant users' TOTP secrets, base64 of exactly 32
     * bytes, separate from PLATFORM_MFA_KEY so the two rotate independently. Required at boot only when
     * NODE_ENV=production (`productionProblems`); elsewhere optional, and the tenant MFA operations refuse
     * when it is absent. Blobs carry a key id (`v2.<kid>.…`), so a rotation sets the new key here and the old
     * one in TENANT_MFA_KEY_PREVIOUS: every secret still reads, and each is re-encrypted under the new key at
     * its next use (docs/runbooks/credential-rotation.md).
     */
    TENANT_MFA_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
    /** The tenant key before the current one, during a rotation only (D-110). Same form; must differ from it. */
    TENANT_MFA_KEY_PREVIOUS: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),

    /**
     * Rate limits on the two unauthenticated auth routes (docs/DECISIONS.md D-008).
     * Counted PER CLIENT IP, shared by every instance, in Postgres (rate_limit_buckets, D-085).
     *
     * The limit is the number that SUCCEEDS: the N+1th request in a window is
     * refused with 429 RATE_LIMITED, and the refusal lasts another full window.
     * Every request counts, whether it succeeded or failed validation, so N
     * correct logins a minute also trip it -- size these above honest use.
     *
     * The client IP comes from Express `req.ip`, so these are only as meaningful
     * as TRUST_PROXY: at 0 behind a proxy every request carries the proxy's
     * address and all tenants share ONE bucket (a platform-wide lockout at the
     * limit); above the real hop count a client can forge X-Forwarded-For and
     * give itself a fresh bucket per request. See D-007.
     *
     * TTLs are seconds here (the throttler wants milliseconds; auth.throttle.ts
     * converts), matching JWT_ACCESS_TTL / JWT_REFRESH_TTL.
     */
    AUTH_LOGIN_RATE_LIMIT: z.coerce.number().int().positive().default(10),
    AUTH_LOGIN_RATE_TTL: z.coerce.number().int().positive().default(60),
    AUTH_SIGNUP_RATE_LIMIT: z.coerce.number().int().positive().default(5),
    AUTH_SIGNUP_RATE_TTL: z.coerce.number().int().positive().default(900),
    /** `GET /public/plans`, the landing page's price list: its own bucket (D-064). */
    PUBLIC_RATE_LIMIT: z.coerce.number().int().positive().default(60),
    PUBLIC_RATE_TTL: z.coerce.number().int().positive().default(60),
    /** `POST /auth/verify-email` (M11 Task 4): its own per-IP bucket, as login's numbers. */
    AUTH_VERIFY_RATE_LIMIT: z.coerce.number().int().positive().default(10),
    AUTH_VERIFY_RATE_TTL: z.coerce.number().int().positive().default(60),
    /**
     * The per-account failed-login limit (M10 gap 8, Ruling M10-d, src/auth/account-lock.service.ts):
     * this many failed sign-ins per identifier (tenant or platform) within AUTH_ACCOUNT_FAIL_TTL
     * seconds, and the next attempt, the right password included, is 429 RATE_LIMITED until the window
     * ends. Unlike the per-IP limits above, only FAILURES count, and a success, a password reset or a
     * password change clears the count. Shared by every instance (rate_limit_buckets).
     */
    AUTH_ACCOUNT_FAIL_LIMIT: z.coerce.number().int().positive().default(10),
    AUTH_ACCOUNT_FAIL_TTL: z.coerce.number().int().positive().default(900),
    /**
     * The per-user and per-company limits on signed-in tenant routes (M14-i, docs/DECISIONS.md D-111,
     * src/common/throttle/tenant-throttle.ts). Keyed on the token's user id (`sub`) or, for EXPORT, its
     * company id (`cid`), never on the IP: a site office's phones share one NAT address. Same semantics
     * as the per-IP limits above (the limit is the count that succeeds; every request counts) and the
     * same shared store. TTLs in seconds.
     * - USER: every authenticated tenant route, per user.
     * - SYNC: `/sync/*` (reference and commands), per user; a refused batch stays queued on the phone.
     * - IMPORT: `POST /imports` and `POST /imports/:id/commit`, per user.
     * - EXPORT: the `.pdf` and `.xlsx` downloads (reports, item card, import template and issues), per company.
     */
    USER_RATE_LIMIT: z.coerce.number().int().positive().default(600),
    USER_RATE_TTL: z.coerce.number().int().positive().default(60),
    SYNC_RATE_LIMIT: z.coerce.number().int().positive().default(60),
    SYNC_RATE_TTL: z.coerce.number().int().positive().default(60),
    IMPORT_RATE_LIMIT: z.coerce.number().int().positive().default(20),
    IMPORT_RATE_TTL: z.coerce.number().int().positive().default(600),
    EXPORT_RATE_LIMIT: z.coerce.number().int().positive().default(30),
    EXPORT_RATE_TTL: z.coerce.number().int().positive().default(60),

    CORS_ORIGINS: z
      .string()
      .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
      .refine((v) => v.length > 0, 'CORS_ORIGINS must list at least one origin'),
    /** The web app's origin; payment callback and fake-checkout URLs are built on it (D-052). */
    PUBLIC_WEB_URL: z.string().url(),
    MAIL_FROM: z.string().email(),

    /**
     * The payment provider (D-052). Unset (or empty): none -- the pay endpoint answers
     * PAYMENT_PROVIDER_UNAVAILABLE and only manual payments work. `fake` is for development and
     * tests, refused unless NODE_ENV is explicitly `development` or `test` (`parseEnv`); `paystack` is the
     * first real provider (Task 5c).
     */
    PAYMENT_PROVIDER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['fake', 'paystack', 'paddle']).optional()),
    /** HMAC-SHA256 key of the fake provider's webhooks. Required when PAYMENT_PROVIDER=fake. */
    FAKE_PAYMENT_SECRET: z.string().min(16, 'FAKE_PAYMENT_SECRET must be at least 16 characters').optional(),
    /** Paystack's secret key (API calls and the webhook HMAC). Required when PAYMENT_PROVIDER=paystack. */
    PAYSTACK_SECRET_KEY: z.string().min(1).optional(),
    /**
     * M31 (D-201): Paddle. All five are required with PAYMENT_PROVIDER=paddle, and the key and the client token must be
     * of the environment PADDLE_ENV names, so a test key cannot serve real customers nor a live key a test.
     * PADDLE_CLIENT_TOKEN is public: the checkout page sends it to the browser. The other two are secrets.
     */
    PADDLE_ENV: z.preprocess(emptyToUndefined, z.enum(['sandbox', 'live']).optional()),
    PADDLE_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
    PADDLE_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().startsWith('pdl_ntfset_').optional()),
    PADDLE_CLIENT_TOKEN: z.preprocess(emptyToUndefined, z.string().optional()),
    /** The checkout page's own origin, such as https://pay.raseedstock.com, so Paddle's script never shares the app's. Unset: the app's. */
    PADDLE_PAY_ORIGIN: z.preprocess(emptyToUndefined, z.string().url().startsWith('https://').optional()),
    /** Paddle's product for each plan and add-on, as JSON. Amounts are not here: they are ours (`plan_prices`). */
    PADDLE_PRODUCT_IDS: z.preprocess(emptyToUndefined, z.string().transform(parsePaddleProducts).optional()),

    /**
     * The email provider (M8 Task 11, R9). Unset (or empty): none -- POST /auth/forgot-password still
     * answers 202 and sends nothing. `fake` records messages in memory, for development and tests, and is
     * refused unless NODE_ENV is explicitly `development` or `test` (`parseEnv`), as fake payments are;
     * `resend` sends through Resend's HTTP API and needs RESEND_API_KEY and EMAIL_FROM.
     */
    EMAIL_PROVIDER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['fake', 'resend']).optional()),
    /** Resend's API key. Required when EMAIL_PROVIDER=resend. */
    RESEND_API_KEY: z.string().min(1).optional(),
    /**
     * The sender of every email: `no-reply@<domain>` or `Raseed <no-reply@<domain>>`, on a domain verified
     * in Resend. Required when EMAIL_PROVIDER=resend. Separate from the older MAIL_FROM, which nothing sends
     * from.
     */
    EMAIL_FROM: z
      .preprocess((v) => (v === '' ? undefined : v), z.string().max(320).optional())
      .refine((v) => v === undefined || isSenderAddress(v), 'must be an address, or "Name <address>"'),
    /**
     * M17c (C4): the signing secret of the Resend webhook endpoint (`whsec_` and base64, from Resend's dashboard).
     * Unset (or empty): `POST /webhooks/resend` answers 404 and the terms emails keep only their send result.
     */
    RESEND_WEBHOOK_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^whsec_[A-Za-z0-9+/]+={0,2}$/, 'must be whsec_ followed by base64').optional()),

    /**
     * M13-e: the minimum web-client level, sent on every response as X-Raseed-Min-Client. Advisory: a client
     * below it prompts the user to update; no request is refused. Default CLIENT_LEVEL (packages/shared). Raise it
     * only after the web release that carries the new CLIENT_LEVEL is live.
     */
    MIN_CLIENT_LEVEL: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).default(CLIENT_LEVEL)),

    /**
     * M26: a planned-maintenance window, shown to every signed-in user as a banner (`GET /me`, `me/maintenance.ts`).
     * Both set (ISO 8601 with an offset or Z, the end after the start) or both unset (or empty); the notice goes away
     * by itself at the end instant.
     */
    MAINTENANCE_STARTS_AT: z.preprocess((v) => (v === '' ? undefined : v), z.string().datetime({ offset: true }).optional()),
    MAINTENANCE_ENDS_AT: z.preprocess((v) => (v === '' ? undefined : v), z.string().datetime({ offset: true }).optional()),

    /**
     * M24 (D-195): the full replay stores a ledger checkpoint after every this-many contributing rows of a ledger.
     * A positive integer: the engine does not guard it. Leave unset in production; tests set it lower.
     */
    LEDGER_CHECKPOINT_EVERY: z.coerce.number().int().min(1).max(65_536).default(256),

    /**
     * M10 gap 10 (Ruling M10-f): refuse passwords found in known breaches (HIBP range API, fail-open).
     * `hibp` | `off`. Unset (or empty): `hibp` when NODE_ENV=production, `off` otherwise, so tests and local
     * development never call out. Resolved to one of the two by the transform at the end of this schema.
     */
    BREACHED_PASSWORD_CHECK: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['hibp', 'off']).optional()),

    /**
     * M15 (C17, A1, D-122): the bearer secret of `POST /jobs/:job`, which the `backup` cron calls over Railway's
     * private network. Unset (or empty): the route answers 404, as if absent. No boot guard: the release step sets it.
     * Never logged or echoed.
     */
    JOBS_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32, 'JOBS_TOKEN must be at least 32 characters').optional()),
    /**
     * M15 (Ruling P-c): companies every job skips, comma-separated uuids (the synthetic monitoring tenant). Unset or
     * empty: none.
     */
    JOBS_SKIP_COMPANY_IDS: z
      .string()
      .optional()
      .transform((v) => (v ?? '').split(',').map((id) => id.trim().toLowerCase()).filter(Boolean))
      .refine((ids) => ids.every((id) => z.string().uuid().safeParse(id).success), 'must be comma-separated uuids'),
  });

/** Every variable the API's schema names, for `env-doc.test.ts`, which pins docs/INFRASTRUCTURE.md to it. */
export const ENV_KEYS: readonly string[] = Object.keys(envObject.shape);

const envSchema = envObject
  .refine((v) => v.JWT_ACCESS_SECRET !== v.JWT_REFRESH_SECRET, {
    message: 'JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ',
    path: ['JWT_REFRESH_SECRET'],
  })
  .superRefine((v, ctx) => {
    if (v.PLATFORM_JWT_SECRET === v.JWT_ACCESS_SECRET || v.PLATFORM_JWT_SECRET === v.JWT_REFRESH_SECRET) {
      // D-053: one secret for both realms would let a token cross between them.
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['PLATFORM_JWT_SECRET'], message: 'must differ from JWT_ACCESS_SECRET and JWT_REFRESH_SECRET' });
    }
    if (v.TENANT_MFA_KEY_PREVIOUS !== undefined && v.TENANT_MFA_KEY_PREVIOUS === v.TENANT_MFA_KEY) {
      // D-110: a rotation names two different keys; the same one twice is a mistake that hides a missed step.
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['TENANT_MFA_KEY_PREVIOUS'], message: 'must differ from TENANT_MFA_KEY' });
    }
    if ((v.BETTERSTACK_LOGS_URL === undefined) !== (v.BETTERSTACK_LOGS_TOKEN === undefined)) {
      // D-188: half a configuration is a mistake; refuse it rather than silently ship nothing.
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['BETTERSTACK_LOGS_URL'], message: 'BETTERSTACK_LOGS_URL and BETTERSTACK_LOGS_TOKEN must be set together (both or neither)' });
    }
    if ((v.MAINTENANCE_STARTS_AT === undefined) !== (v.MAINTENANCE_ENDS_AT === undefined)) {
      const missing = v.MAINTENANCE_STARTS_AT === undefined ? 'MAINTENANCE_STARTS_AT' : 'MAINTENANCE_ENDS_AT';
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [missing], message: `${missing} must be set with the other (both or neither)` });
    } else if (v.MAINTENANCE_STARTS_AT !== undefined && v.MAINTENANCE_ENDS_AT !== undefined && Date.parse(v.MAINTENANCE_ENDS_AT) <= Date.parse(v.MAINTENANCE_STARTS_AT)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['MAINTENANCE_ENDS_AT'], message: 'must be after MAINTENANCE_STARTS_AT' });
    }
    // The fake provider's NODE_ENV rule is in parseEnv: it needs the raw value, before the default.
    if (v.PAYMENT_PROVIDER === 'fake' && !v.FAKE_PAYMENT_SECRET) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['FAKE_PAYMENT_SECRET'], message: 'required when PAYMENT_PROVIDER=fake' });
    }
    if (v.PAYMENT_PROVIDER === 'paystack' && !v.PAYSTACK_SECRET_KEY) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['PAYSTACK_SECRET_KEY'], message: 'required when PAYMENT_PROVIDER=paystack' });
    }
    if (v.PAYMENT_PROVIDER === 'paddle') for (const issue of paddleProblems(v)) ctx.addIssue(issue);
    // The fake email provider's NODE_ENV rule is in parseEnv too, for the same reason.
    if (v.EMAIL_PROVIDER === 'resend' && !v.RESEND_API_KEY) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['RESEND_API_KEY'], message: 'required when EMAIL_PROVIDER=resend' });
    }
    if (v.EMAIL_PROVIDER === 'resend' && !v.EMAIL_FROM) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['EMAIL_FROM'], message: 'required when EMAIL_PROVIDER=resend' });
    }
  })
  // The default of BREACHED_PASSWORD_CHECK depends on NODE_ENV, so it is resolved here, not in the field.
  .transform((v) => ({ ...v, BREACHED_PASSWORD_CHECK: v.BREACHED_PASSWORD_CHECK ?? (v.NODE_ENV === 'production' ? ('hibp' as const) : ('off' as const)) }));

export type Env = z.infer<typeof envSchema>;

/**
 * D-052 (M6 final review, M6): the fake provider marks invoices paid on request, so it must never serve real
 * tenants. It is allowed only when NODE_ENV is EXPLICITLY `development` or `test` in the source, not merely
 * "not production": the schema defaults an unset NODE_ENV to development, and a real host that forgot the
 * variable must not boot with it. Read from the raw source, because the parsed value carries that default.
 */
const FAKE_PROVIDER_NODE_ENVS: ReadonlySet<string> = new Set(['development', 'test']);

/** A plain-http origin is tolerated only for these exact hosts: the staging smoke test runs the production image on localhost (M7 A3). */
const LOCAL_HTTP_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

function isAcceptableOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false; // an unparseable value is reported by the schema; do not double-report it as non-https
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && !url.username && !url.password && LOCAL_HTTP_HOSTS.has(url.hostname);
}

/** An MFA key (PLATFORM_MFA_KEY, TENANT_MFA_KEY) is canonical base64 that decodes to exactly 32 bytes. */
function isValidMfaKey(value: string): boolean {
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === value;
}

/**
 * One MFA key's production problem, or null: missing (when `required`), not base64 of exactly 32 bytes, or the
 * published development placeholder. Base64 hides the "dev-only" marker from a raw-string check, so the decoded
 * bytes are searched: the published dev keys decode to "...dev-only...".
 */
function mfaKeyProblem(name: string, value: string | undefined, required: boolean): string | null {
  if (value === undefined || value === '') {
    return required ? `  ${name}: required in production (base64 of 32 random bytes: openssl rand -base64 32)` : null;
  }
  if (!isValidMfaKey(value)) return `  ${name}: must be base64 of exactly 32 bytes`;
  if (Buffer.from(value, 'base64').includes('dev-only')) {
    return `  ${name}: a development placeholder (decodes to text containing "dev-only") is refused in production`;
  }
  return null;
}

/**
 * M7: what NODE_ENV=production additionally refuses, beyond the schema. Reads the raw source (the schema may
 * have failed on something else) and never prints a value: these are secrets and connection strings.
 */
function productionProblems(source: NodeJS.ProcessEnv | Record<string, string | undefined>): string[] {
  const out: string[] = [];
  const secrets = ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'PLATFORM_JWT_SECRET'] as const;
  for (const name of secrets) {
    const v = source[name];
    if (v === undefined) continue; // the schema reports a missing one
    if (v.includes('dev-only')) out.push(`  ${name}: a development placeholder (contains "dev-only") is refused in production`);
    else if (v.length < 32) out.push(`  ${name}: must be at least 32 characters in production`);
  }
  for (let i = 0; i < secrets.length; i++) {
    for (let j = i + 1; j < secrets.length; j++) {
      const a = source[secrets[i]!];
      if (a !== undefined && a === source[secrets[j]!]) out.push(`  ${secrets[j]}: must differ from ${secrets[i]}`);
    }
  }
  // M10 (PLATFORM_MFA_KEY) and M14 (TENANT_MFA_KEY, D-110): the same rules for both keys, and they must differ.
  for (const name of ['PLATFORM_MFA_KEY', 'TENANT_MFA_KEY'] as const) {
    const problem = mfaKeyProblem(name, source[name], true);
    if (problem) out.push(problem);
  }
  const previousProblem = mfaKeyProblem('TENANT_MFA_KEY_PREVIOUS', source.TENANT_MFA_KEY_PREVIOUS, false);
  if (previousProblem) out.push(previousProblem);
  const tenantKey = source.TENANT_MFA_KEY;
  if (tenantKey && tenantKey === source.PLATFORM_MFA_KEY) out.push('  TENANT_MFA_KEY: must differ from PLATFORM_MFA_KEY');
  if (source.TRUST_PROXY === undefined || Number(source.TRUST_PROXY) === 0) {
    out.push('  TRUST_PROXY: must be the real proxy hop count (1 or more) in production; 0 puts every client in one rate-limit bucket');
  }
  const web = source.PUBLIC_WEB_URL;
  if (web !== undefined && web !== '' && !isAcceptableOrigin(web)) out.push('  PUBLIC_WEB_URL: must be https:// in production');
  const origins = (source.CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  if (origins.some((o) => !isAcceptableOrigin(o))) out.push('  CORS_ORIGINS: every origin must be https:// in production');
  const db = source.DATABASE_URL;
  if (db !== undefined && db !== '' && !/[?&]connection_limit=[1-9]\d*(?:&|$)/.test(db)) {
    out.push('  DATABASE_URL: must set connection_limit in production (it bounds in-flight requests)');
  }
  return out;
}

export function parseEnv(source: NodeJS.ProcessEnv | Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  // Boot must fail with every problem listed, not just the first, so a
  // misconfigured deploy is fixed in one pass. Values are never printed --
  // these are secrets.
  const lines = result.success ? [] : result.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
  if (source.PAYMENT_PROVIDER === 'fake' && !FAKE_PROVIDER_NODE_ENVS.has(source.NODE_ENV ?? '')) {
    lines.push('  PAYMENT_PROVIDER: fake is refused unless NODE_ENV is explicitly development or test (never in production)');
  }
  // M8 Task 11 (R9): the fake email provider writes reset links into process memory instead of a mailbox;
  // the same explicit-NODE_ENV rule as fake payments, so production (or a forgotten NODE_ENV) refuses it.
  if (source.EMAIL_PROVIDER === 'fake' && !FAKE_PROVIDER_NODE_ENVS.has(source.NODE_ENV ?? '')) {
    lines.push('  EMAIL_PROVIDER: fake is refused unless NODE_ENV is explicitly development or test (never in production)');
  }
  if (source.NODE_ENV === 'production') lines.push(...productionProblems(source));
  if (result.success && lines.length === 0) return result.data;
  throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
}

let cached: Env | undefined;

/** Parsed lazily so importing this module in a unit test does not require a full env. */
export function getEnv(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Test-only. */
export function resetEnvCache(): void {
  cached = undefined;
}
