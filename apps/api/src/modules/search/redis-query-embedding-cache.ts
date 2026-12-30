/**
 * WHY HASHED FAIL-OPEN REDIS QUERY VECTOR CACHE:
 * 1. Toggling format/document filters or retrying a recent search reuses the exact same
 *    1536-dim query vector for 5 minutes without paying another embedding API round trip.
 * 2. The Redis key is SHA-256(embeddingModel + ':' + normalizeArabicSearchText(query).toLowerCase())
 *    so raw user search text is never written to Redis keys or values.
 * 3. Every Redis read/write is bounded by a 250ms timeout and fails open on error or when
 *    REDIS_CLIENT is null (stub/test mode), ensuring Redis outages never break search.
 */
import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';
import {
  EMBEDDING_VECTOR_DIMENSIONS,
  normalizeArabicSearchText,
  SEARCH_CONFIG,
  type EmbeddingModelId,
} from '@ai-companion/shared';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.module.js';

export function buildQueryEmbeddingCacheKey(
  embeddingModel: EmbeddingModelId,
  rawQueryText: string,
): string {
  const canonical = normalizeArabicSearchText(rawQueryText).toLowerCase();
  const digest = createHash('sha256').update(`${embeddingModel}:${canonical}`).digest('hex');
  return `search:qvec:${digest}`;
}

async function withFailOpenTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

@Injectable()
export class RedisQueryEmbeddingCache {
  constructor(@Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null) {}

  async get(
    embeddingModel: EmbeddingModelId,
    rawQueryText: string,
  ): Promise<readonly number[] | null> {
    if (!this.redis) {
      return null;
    }

    const key = buildQueryEmbeddingCacheKey(embeddingModel, rawQueryText);
    const raw = await withFailOpenTimeout<string | null>(
      this.redis.get(key),
      SEARCH_CONFIG.queryEmbeddingCacheTimeoutMs,
      null,
    );
    if (!raw) {
      return null;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !Array.isArray(parsed) ||
        parsed.length !== EMBEDDING_VECTOR_DIMENSIONS ||
        !parsed.every((n) => typeof n === 'number' && Number.isFinite(n))
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async set(
    embeddingModel: EmbeddingModelId,
    rawQueryText: string,
    vector: readonly number[],
  ): Promise<void> {
    if (!this.redis || vector.length !== EMBEDDING_VECTOR_DIMENSIONS) {
      return;
    }

    const key = buildQueryEmbeddingCacheKey(embeddingModel, rawQueryText);
    await withFailOpenTimeout<unknown>(
      this.redis.set(
        key,
        JSON.stringify(vector),
        'EX',
        SEARCH_CONFIG.queryEmbeddingCacheTtlSeconds,
      ),
      SEARCH_CONFIG.queryEmbeddingCacheTimeoutMs,
      null,
    );
  }
}
