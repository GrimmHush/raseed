import type { INestApplication } from '@nestjs/common';
import { json, raw } from 'body-parser';
import { MIN_CLIENT_HEADER } from '@raseed/shared';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { getEnv } from '../config/env';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';
import { assignRequestId } from './logging/request-id.middleware';

/**
 * The HTTP surface shared by the real server (main.ts) and the e2e app
 * (createTestApp): helmet, cookie parsing, the CORS allowlist and the exception
 * filter. One function, so the app the suite tests cannot drift from the app
 * that ships (docs/M0-RULINGS.md ruling 52).
 *
 * Deliberately NOT here:
 * - `trust proxy`. supertest talks to the socket directly, and the hop count is
 *   environment-specific (docs/DECISIONS.md D-007), so main.ts sets it.
 * - A global ValidationPipe. None exists: validation is zod, applied per route.
 */
/** D-044: a sync batch is up to 50 whole entries; the client keeps each request under about 1 MB. */
export const SYNC_COMMANDS_BODY_LIMIT = '2mb';

/** D-052: a provider webhook is a small JSON event; Nest's default JSON limit. */
export const WEBHOOK_BODY_LIMIT = '100kb';

export function configureApp(app: INestApplication): void {
  // M15 (C9, D-127): first of all, so every response, a body parser's refusal included, carries its request id (in the
  // header, and in the error body AllExceptionsFilter writes). RequestIdMiddleware then finds the id set and keeps it.
  app.use(function requestId(req: Parameters<typeof assignRequestId>[0], res: Parameters<typeof assignRequestId>[1], next: () => void) {
    assignRequestId(req, res);
    next();
  });
  // M14-k: helmet's defaults, except that no page may frame an API response (X-Frame-Options DENY and
  // frame-ancestors 'none'), and the CSP allows nothing else either: the API serves JSON and attachments, never a
  // page (the web downloads them with fetch into a blob, components/useDownload.ts, and frames none of them).
  // The web origin's own CSP is Caddy's (apps/web/Caddyfile). HSTS stays helmet's 1 year, includeSubDomains,
  // no preload (an owner decision).
  app.use(
    helmet({
      frameguard: { action: 'deny' },
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"], frameAncestors: ["'none'"] },
      },
    }),
  );
  // M13: an API response is never cached and carries no ETag (Express's default weak ETag would invite
  // revalidation of per-user data). A handler that sets its own Cache-Control (the downloads: no-store) keeps it;
  // the check runs as headers are written, after the handler.
  (app.getHttpAdapter().getInstance() as { set: (key: string, value: unknown) => void }).set('etag', false);
  app.use(function noStoreByDefault(_req: unknown, res: { getHeader(n: string): unknown; setHeader(n: string, v: string): void; writeHead: (...a: unknown[]) => unknown }, next: () => void) {
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (...args: unknown[]) => {
      if (res.getHeader('Cache-Control') === undefined) res.setHeader('Cache-Control', 'no-store');
      return writeHead(...args);
    };
    next();
  });
  // M13-e: every response, errors and 404s included, says the minimum web-client level (advisory; see CLIENT_LEVEL).
  const minClientLevel = String(getEnv().MIN_CLIENT_LEVEL);
  app.use(function minClientHeader(_req: unknown, res: { setHeader(n: string, v: string): void }, next: () => void) {
    res.setHeader(MIN_CLIENT_HEADER, minClientLevel);
    next();
  });
  app.use(cookieParser());
  // D-044: POST /sync/commands alone reads JSON bodies up to 2 MB; every other route keeps Nest's 100 KB
  // default. Registered before app.init(), so it runs before Nest's own parser, which then sees the body
  // already read and leaves it. Wrapped in a named function on purpose: Nest skips installing its global
  // JSON parser if a layer named `jsonParser` (body-parser's own name) is already on the stack.
  const syncJson = json({ limit: SYNC_COMMANDS_BODY_LIMIT });
  app.use('/sync/commands', function syncCommandsBody(req: unknown, res: unknown, next: () => void) {
    (syncJson as (req: unknown, res: unknown, next: () => void) => void)(req, res, next);
  });
  // D-052, A9: a payment webhook's signature is over the EXACT bytes the provider sent, so its body must
  // never be parsed and re-serialised. Neither main.ts nor the e2e app creates Nest with `rawBody: true`,
  // so `req.rawBody` is not populated; rather than switch that on for every route (and keep two
  // NestFactory call sites in step), this path gets body-parser's `raw` for ANY content type, before
  // Nest's JSON parser, which then sees the body already read and leaves it. `req.body` is a Buffer
  // there. Named function for the same reason as the sync parser above.
  const webhookRaw = raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT });
  app.use('/billing/webhooks', function paymentWebhookRawBody(req: unknown, res: unknown, next: () => void) {
    (webhookRaw as (req: unknown, res: unknown, next: () => void) => void)(req, res, next);
  });
  // M17c (C4): the Resend webhook is signed the same way (Svix, over the exact bytes), so it gets the same parser.
  app.use('/webhooks/resend', function resendWebhookRawBody(req: unknown, res: unknown, next: () => void) {
    (webhookRaw as (req: unknown, res: unknown, next: () => void) => void)(req, res, next);
  });
  app.enableCors({
    origin: getEnv().CORS_ORIGINS,
    credentials: true, // the refresh token is an httpOnly cookie
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-device-id'],
    exposedHeaders: ['x-request-id', MIN_CLIENT_HEADER],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
}
