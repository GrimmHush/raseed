// First, so error tracking is in place before anything else loads. A no-op without SENTRY_DSN.
import './instrument';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { configureApp } from './common/configure-app';
import { getEnv } from './config/env';

async function bootstrap(): Promise<void> {
  // Parsed before the app is created so a bad environment fails at boot with a
  // full list of problems, not on the first request that happens to need a var.
  const env = getEnv();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  // Every Nest Logger (bootstrap, the exception filter, services) now writes the same JSON lines
  // as the request log. bufferLogs above holds anything logged before this point.
  app.useLogger(app.get(PinoLogger));
  // Configuration, not a constant. 0 in dev (no proxy: req.ip is the socket
  // address); the real hop count in production (Railway = 3, measured in D-077; it
  // is not the 2 first assumed; docs/DEPLOY-RAILWAY.md). Trusting more hops
  // than exist lets a client forge X-Forwarded-For, making the IP in the audit
  // log attacker-controlled; trusting fewer records the proxy's address on every
  // row. See docs/DECISIONS.md D-007.
  app.set('trust proxy', env.TRUST_PROXY);
  configureApp(app);
  app.enableShutdownHooks();

  await app.listen(env.PORT);
  new Logger('bootstrap').log(`Raseed API listening on :${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
