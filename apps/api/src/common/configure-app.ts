import type { INestApplication } from '@nestjs/common';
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
export function configureApp(app: INestApplication): void {
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: getEnv().CORS_ORIGINS,
    credentials: true, // the refresh token is an httpOnly cookie
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-device-id'],
    exposedHeaders: ['x-request-id'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
}
