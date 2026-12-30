import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RedisOrMemoryThrottlerStorage, UserAwareThrottlerGuard } from './user-throttler.js';

describe('UserAwareThrottlerGuard and RedisOrMemoryThrottlerStorage (Spec 0004 AC-6)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks authenticated requests by verified userId and unauthenticated requests by IP', async () => {
    const guard = Object.create(UserAwareThrottlerGuard.prototype) as {
      getTracker(req: Record<string, unknown>): Promise<string>;
    };

    expect(
      await guard.getTracker({
        currentUser: { userId: 'usr_42' },
        ip: '203.0.113.10',
      }),
    ).toBe('user:usr_42');

    expect(await guard.getTracker({ ip: '203.0.113.10' })).toBe('ip:203.0.113.10');
    expect(await guard.getTracker({})).toBe('ip:unknown');
  });

  it('enforces in-memory rate limits and resets cleanly after TTL expires', async () => {
    vi.useFakeTimers();
    const storage = new RedisOrMemoryThrottlerStorage(null);

    const hit1 = await storage.increment('user:1', 60_000, 2, 60_000, 'default');
    expect(hit1.totalHits).toBe(1);
    expect(hit1.isBlocked).toBe(false);

    const hit2 = await storage.increment('user:1', 60_000, 2, 60_000, 'default');
    expect(hit2.totalHits).toBe(2);
    expect(hit2.isBlocked).toBe(false);

    const hit3 = await storage.increment('user:1', 60_000, 2, 60_000, 'default');
    expect(hit3.totalHits).toBe(3);
    expect(hit3.isBlocked).toBe(true);

    vi.advanceTimersByTime(60_001);
    const afterExpiry = await storage.increment('user:1', 60_000, 2, 60_000, 'default');
    expect(afterExpiry.totalHits).toBe(1);
    expect(afterExpiry.isBlocked).toBe(false);
  });

  it('delegates distributed rate limiting to Redis when a client is configured', async () => {
    let counter = 0;
    const mockRedis = {
      incr: vi.fn(async () => {
        counter += 1;
        return counter;
      }),
      pttl: vi.fn(async () => -1),
      pexpire: vi.fn(async () => 1),
    } as unknown as Redis;

    const storage = new RedisOrMemoryThrottlerStorage(mockRedis);
    const first = await storage.increment('user:99', 60_000, 1, 60_000, 'default');
    expect(first.totalHits).toBe(1);
    expect(first.isBlocked).toBe(false);
    expect(mockRedis.pexpire).toHaveBeenCalledWith('throttle:default:user:99', 60_000);

    const second = await storage.increment('user:99', 60_000, 1, 60_000, 'default');
    expect(second.totalHits).toBe(2);
    expect(second.isBlocked).toBe(true);
  });
});
