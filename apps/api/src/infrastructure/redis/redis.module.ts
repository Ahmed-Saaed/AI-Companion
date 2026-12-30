/**
 * WHY RedisModule RETURNS null IN stub AND test MODES:
 * Production and live local development back Better Auth secondaryStorage and
 * @nestjs/throttler with Redis so rate limits and session lookups survive horizontal
 * scaling and restarts. In ADAPTER_MODE=stub or NODE_ENV=test, returning null lets
 * unit and PostgreSQL integration tests use deterministic in-memory rate limiting
 * without requiring a live Redis container unless explicitly configured.
 */
import { Global, Inject, Module, Optional, type OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { ApiEnv } from '../../config/env.schema.js';

export const REDIS_CLIENT = Symbol.for('ai-companion.infrastructure.redis-client');

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>): Redis | null => {
        const adapterMode = config.get('ADAPTER_MODE', { infer: true });
        const nodeEnv = config.get('NODE_ENV', { infer: true });

        if (adapterMode === 'stub') {
          return null;
        }

        // Honor explicit TEST_REDIS_URL in live test env so Redis Stream integration tests run
        // against real Redis, while keeping unit & Postgres-only tests Redis-free when unset.
        const explicitTestRedisUrl = process.env['TEST_REDIS_URL']?.trim();
        if (nodeEnv === 'test' && !explicitTestRedisUrl) {
          return null;
        }

        const redisUrl =
          nodeEnv === 'test' && explicitTestRedisUrl
            ? explicitTestRedisUrl
            : config.get('REDIS_URL', { infer: true });
        return new Redis(redisUrl, {
          maxRetriesPerRequest: 3,
          enableReadyCheck: true,
        });
      },
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnApplicationShutdown {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.redis) {
      await this.redis.quit();
    }
  }
}
