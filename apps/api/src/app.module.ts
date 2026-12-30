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
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { validateApiEnv } from './config/env.schema.js';
import { AiProvidersModule } from './infrastructure/ai/ai-providers.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { EmailModule } from './infrastructure/email/email.module.js';
import { NotificationModule } from './infrastructure/notifications/notification.module.js';
import { OutboxModule } from './infrastructure/outbox/outbox.module.js';
import { REDIS_CLIENT, RedisModule } from './infrastructure/redis/redis.module.js';
import { RetrievalModule } from './infrastructure/retrieval/retrieval.module.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { StreamBufferModule } from './infrastructure/streaming/stream-buffer.module.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { AuthModule } from './modules/auth/auth.module.js';
import {
  RedisOrMemoryThrottlerStorage,
  UserAwareThrottlerGuard,
} from './modules/auth/user-throttler.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { SavedModule } from './modules/saved/saved.module.js';
import { SearchModule } from './modules/search/search.module.js';
import { SpacesModule } from './modules/spaces/spaces.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateApiEnv,
    }),
    DatabaseModule,
    RedisModule,
    StorageModule,
    OutboxModule,
    EmailModule,
    NotificationModule,
    AiProvidersModule,
    RetrievalModule,
    StreamBufferModule,
    ThrottlerModule.forRootAsync({
      inject: [{ token: REDIS_CLIENT, optional: true }],
      useFactory: (redis: Redis | null) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60_000,
            limit: 120,
          },
        ],
        storage: new RedisOrMemoryThrottlerStorage(redis),
      }),
    }),
    AuthModule,
    HealthModule,
    UsersModule,
    SpacesModule,
    DocumentsModule,
    ChatModule,
    SavedModule,
    SearchModule,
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
    // AuthGuard MUST register before UserAwareThrottlerGuard so authenticated requests
    // are rejected or verified first and throttled per userId rather than only IP.
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: UserAwareThrottlerGuard,
    },
  ],
})
export class AppModule {}
