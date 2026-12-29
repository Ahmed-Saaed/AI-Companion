import 'reflect-metadata';
import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { OUTBOX_JOB_PORT, type OutboxJobPort } from './infrastructure/ports/index.js';
import { WorkerModule } from './worker.module.js';

export async function bootstrapWorkerContext(options?: {
  readonly exitAfterInit?: boolean;
}): Promise<void> {
  const logger = new Logger('WorkerBootstrap');
  const context = await NestFactory.createApplicationContext(WorkerModule, {
    logger: new ConsoleLogger({
      json: true,
      logLevels: ['log', 'warn', 'error', 'fatal'],
      redact: [
        'apiKey',
        'plaintextApiKey',
        'BYOK_MASTER_KEY_CURRENT',
        'BYOK_MASTER_KEY_PREVIOUS',
      ],
    }),
  });

  context.enableShutdownHooks();

  const outboxPort = context.get<OutboxJobPort>(OUTBOX_JOB_PORT);
  await outboxPort.triggerImmediateRelaySweep();
  logger.log('AI Companion headless worker context initialized');

  if (options?.exitAfterInit) {
    await context.close();
    return;
  }

  const shutdown = async (signal: string) => {
    logger.log('Shutting down worker context cleanly', { signal });
    await context.close();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

const isDirectEntrypoint =
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('worker.js') || process.argv[1].endsWith('worker.ts'));

if (isDirectEntrypoint) {
  const smokeOnly = process.argv.includes('--smoke-check');
  void bootstrapWorkerContext({ exitAfterInit: smokeOnly });
}
