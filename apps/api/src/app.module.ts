/**
 * WHY ONE MODULAR MONOLITH APP MODULE:
 * Domain modules (health today; auth, users, spaces, documents, uploads, ingestion,
 * retrieval, ai, conversations, takeaways, flashcards, saved, usage, and billing as each
 * Tracer Bullet slice lands) live in src/modules/* and talk exclusively to exported
 * service interfaces and Symbol-injected infrastructure ports in src/infrastructure/*.
 * We avoid premature microservices while keeping module boundaries clean enough to extract
 * later only if measured traffic ever demands it.
 */
import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { validateApiEnv } from './config/env.schema.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { HealthModule } from './modules/health/health.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateApiEnv,
    }),
    DatabaseModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useClass: StandardSchemaValidationPipe,
    },
    {
      provide: APP_FILTER,
      useClass: ApiExceptionFilter,
    },
  ],
})
export class AppModule {}
