import type { INestApplication } from '@nestjs/common';
import { json } from 'body-parser';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { getEnv } from '../config/env';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';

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

export function configureApp(app: INestApplication): void {
  app.use(helmet());
  app.use(cookieParser());
  // D-044: POST /sync/commands alone reads JSON bodies up to 2 MB; every other route keeps Nest's 100 KB
  // default. Registered before app.init(), so it runs before Nest's own parser, which then sees the body
  // already read and leaves it. Wrapped in a named function on purpose: Nest skips installing its global
  // JSON parser if a layer named `jsonParser` (body-parser's own name) is already on the stack.
  const syncJson = json({ limit: SYNC_COMMANDS_BODY_LIMIT });
  app.use('/sync/commands', function syncCommandsBody(req: unknown, res: unknown, next: () => void) {
    (syncJson as (req: unknown, res: unknown, next: () => void) => void)(req, res, next);
  });
  app.enableCors({
    origin: getEnv().CORS_ORIGINS,
    credentials: true, // the refresh token is an httpOnly cookie
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-device-id'],
    exposedHeaders: ['x-request-id'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
}
