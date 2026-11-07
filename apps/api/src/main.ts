import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { getEnv } from './config/env';

async function bootstrap(): Promise<void> {
  // Parsed before the app is created so a bad environment fails at boot with a
  // full list of problems, not on the first request that happens to need a var.
  const env = getEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  // Configuration, not a constant. 0 in dev (no proxy: req.ip is the socket
  // address); the real hop count in production (Railway = 1). Trusting more hops
  // than exist lets a client forge X-Forwarded-For, making the IP in the audit
  // log attacker-controlled; trusting fewer records the proxy's address on every
  // row. See docs/DECISIONS.md D-007.
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: env.CORS_ORIGINS,
    credentials: true, // the refresh token is an httpOnly cookie
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-device-id'],
    exposedHeaders: ['x-request-id'],
  });
  // No global ValidationPipe: it needs class-validator, which this project does not use.
  // Request validation is zod, applied per-route with ZodValidationPipe.
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  await app.listen(env.PORT);
  new Logger('bootstrap').log(`Raseed API listening on :${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
