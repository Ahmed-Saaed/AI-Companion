import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AppModule } from './app.module.js';
import type { ApiEnv } from './config/env.schema.js';
import { registerBetterAuthFastifyScope } from './modules/auth/auth-fastify.mount.js';
import { BetterAuthService } from './modules/auth/better-auth.service.js';

export async function createApiApplication(): Promise<NestFastifyApplication> {
  const fastifyAdapter = new FastifyAdapter({
    trustProxy: true,
  });

  // Note: When passing a custom HTTP adapter (FastifyAdapter), NestFactory options
  // MUST be the third argument so redacted JSON logging is not silently dropped.
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, fastifyAdapter, {
    logger: new ConsoleLogger({
      json: true,
      logLevels: ['log', 'warn', 'error', 'fatal'],
      redact: [
        'password',
        'authorization',
        'cookie',
        'apiKey',
        'plaintextApiKey',
        'BYOK_MASTER_KEY_CURRENT',
        'BYOK_MASTER_KEY_PREVIOUS',
        'BETTER_AUTH_SECRET',
      ],
    }),
  });

  const config = app.get<ConfigService<ApiEnv, true>>(ConfigService);
  const allowedOrigins = config
    .get('CORS_ALLOWED_ORIGINS', { infer: true })
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });

  // Keep /health, /ready, and /api/auth/* (Better Auth in Slice 1) outside /v1 prefix.
  app.setGlobalPrefix('v1', {
    exclude: ['health', 'ready'],
  });

  const betterAuthService = app.get(BetterAuthService);
  registerBetterAuthFastifyScope(app.getHttpAdapter().getInstance(), betterAuthService, config);

  app.enableShutdownHooks();

  const rawServer = app.getHttpServer();
  if (rawServer && typeof rawServer === 'object' && 'keepAliveTimeout' in rawServer) {
    rawServer.keepAliveTimeout = 65_000;
  }

  return app;
}

async function bootstrap(): Promise<void> {
  const logger = new Logger('ApiBootstrap');
  const app = await createApiApplication();
  const config = app.get<ConfigService<ApiEnv, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });

  await app.listen(port, '0.0.0.0');
  logger.log('AI Companion HTTP API listening', { port });
}

const isDirectEntrypoint =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('main.js') || process.argv[1].endsWith('main.ts'));

if (isDirectEntrypoint) {
  void bootstrap();
}
