import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { getEnv } from './config/env';

async function bootstrap(): Promise<void> {
  // Parsed before the app is created so a bad environment fails at boot with a
  // full list of problems, not on the first request that happens to need a var.
  const env = getEnv();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });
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
