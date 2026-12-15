// First, so error tracking is in place before anything else loads. A no-op without SENTRY_DSN.
import { closeSentry } from './instrument';
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger as PinoLogger } from 'nestjs-pino';
import { gracefulShutdown } from './app-shutdown';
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
  // M16-j (audit-16 L38): on a deploy Railway sends SIGTERM (the Dockerfile CMD is exec form, so node is PID 1). app.close()
  // stops the server, lets the requests in flight finish, then closes the pools (AppShutdown); then Sentry flushes; all
  // within SHUTDOWN_TIMEOUT_MS, or the process exits 1 with a log line. Not enableShutdownHooks: it re-raises the signal
  // straight after the hooks, before the flush, and has no deadline.
  const logger = new Logger('shutdown');
  const shutdown = gracefulShutdown({
    close: () => app.close(),
    flushErrors: closeSentry,
    exit: (code) => process.exit(code),
    log: (line) => logger.error(line),
  });
  // `on`, not `once`: a repeated signal must reach the handler (which ignores it), not Node's default, which kills mid-drain.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void shutdown(signal));

  await app.listen(env.PORT);
  new Logger('bootstrap').log(`Raseed API listening on :${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
