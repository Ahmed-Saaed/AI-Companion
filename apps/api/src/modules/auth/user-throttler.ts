/**
 * WHY UserAwareThrottlerGuard KEYS BY currentUser.userId WHEN PRESENT:
 * Mobile users frequently share carrier-grade NAT IP addresses. Keying /v1/* throttles by
 * verified userId (set by AuthGuard which runs immediately before this guard) prevents one
 * heavy user from throttling unrelated readers on the same mobile network.
 */
import { Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerStorage } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import type { RequestWithAuthUser } from './current-user.decorator.js';

interface ThrottlerStorageRecord {
  totalHits: number;
  timeToExpire: number;
  isBlocked: boolean;
  timeToBlockExpire: number;
}

@Injectable()
export class UserAwareThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    const authReq = req as unknown as RequestWithAuthUser & { ip?: string };
    if (authReq.currentUser?.userId) {
      return `user:${authReq.currentUser.userId}`;
    }
    return `ip:${authReq.ip ?? 'unknown'}`;
  }
}

export class RedisOrMemoryThrottlerStorage implements ThrottlerStorage {
  private readonly memoryHits = new Map<string, { count: number; expiresAtMs: number }>();

  constructor(private readonly redis: Redis | null) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const namespacedKey = `throttle:${throttlerName}:${key}`;

    if (this.redis) {
      try {
        const totalHits = await this.redis.incr(namespacedKey);
        let pttl = await this.redis.pttl(namespacedKey);
        if (totalHits === 1 || pttl < 0) {
          await this.redis.pexpire(namespacedKey, ttl);
          pttl = ttl;
        }
        const isBlocked = totalHits > limit;
        return {
          totalHits,
          timeToExpire: Math.max(1, Math.ceil(pttl / 1000)),
          isBlocked,
          timeToBlockExpire: isBlocked ? Math.max(1, Math.ceil(blockDuration / 1000)) : 0,
        };
      } catch {
        // WHY FAIL OPEN TO IN-MEMORY THROTTLE:
        // A transient Redis outage must never turn throttled API routes (such as search
        // or chat) into HTTP 500s; falling back to the local in-memory window preserves
        // per-instance rate limiting while keeping the user's library reachable.
      }
    }

    const now = Date.now();
    const existing = this.memoryHits.get(namespacedKey);
    if (!existing || existing.expiresAtMs <= now) {
      this.memoryHits.set(namespacedKey, { count: 1, expiresAtMs: now + ttl });
      return {
        totalHits: 1,
        timeToExpire: Math.max(1, Math.ceil(ttl / 1000)),
        isBlocked: 1 > limit,
        timeToBlockExpire: 0,
      };
    }

    existing.count += 1;
    const remainingMs = Math.max(0, existing.expiresAtMs - now);
    const isBlocked = existing.count > limit;
    return {
      totalHits: existing.count,
      timeToExpire: Math.max(1, Math.ceil(remainingMs / 1000)),
      isBlocked,
      timeToBlockExpire: isBlocked ? Math.max(1, Math.ceil(blockDuration / 1000)) : 0,
    };
  }
}
