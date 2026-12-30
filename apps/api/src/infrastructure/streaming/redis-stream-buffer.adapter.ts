/**
 * WHY DEDICATED DUPLICATED IOREDIS CONNECTIONS + ABORT FLAGS:
 * 1. ioredis connections put into SUBSCRIBE or blocking XREAD BLOCK mode cannot share the
 *    main command connection without starving rate limits and session lookups. Duplicating
 *    a dedicated connection per SSE tailer / abort subscriber and quitting it in finally
 *    keeps the shared client non-blocking and prevents connection leaks on socket close.
 * 2. Redis Pub/Sub is fire-and-forget: if a user clicks Stop while a generation is still in
 *    `pending` (before subscribeAbort attaches), a Pub/Sub-only cancel would be missed.
 *    Writing a 120s `gen:abort-flag:{generationId}` key alongside PUBLISH guarantees early
 *    cancels are always observed before retrieval or LLM streaming begins.
 * 3. Every XADD refreshes EXPIRE 900 (15 minutes) on `gen:stream:{generationId}` so mobile
 *    clients reconnecting after cell handoffs or app backgrounding can replay from any
 *    1-based sequence cursor.
 */
import {
  generationStreamEventSchema,
  RAG_CONFIG,
  type GenerationStreamEvent,
} from '@ai-companion/shared';
import type { Redis } from 'ioredis';
import type { StreamAbortReason, StreamBufferPort } from '../ports/index.js';

const ABORT_FLAG_TTL_SECONDS = 120;
const TERMINAL_EVENT_TYPES = new Set<GenerationStreamEvent['type']>([
  'completed',
  'failed',
  'cancelled',
]);

function streamKey(generationId: string): string {
  return `gen:stream:${generationId}`;
}

function abortFlagKey(generationId: string): string {
  return `gen:abort-flag:${generationId}`;
}

function abortChannel(generationId: string): string {
  return `gen:abort:${generationId}`;
}

function parseRedisStreamEntry(fields: string[]): GenerationStreamEvent | null {
  for (let i = 0; i < fields.length - 1; i += 2) {
    if (fields[i] === 'payload') {
      const raw = fields[i + 1];
      if (!raw) {
        return null;
      }
      const parsed = generationStreamEventSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    }
  }
  return null;
}

export class RedisStreamBufferAdapter implements StreamBufferPort {
  constructor(private readonly redis: Redis) {}

  async appendEvent(event: GenerationStreamEvent): Promise<void> {
    const key = streamKey(event.generationId);
    const payload = JSON.stringify(event);
    await this.redis
      .multi()
      .xadd(key, '*', 'sequence', String(event.sequence), 'payload', payload)
      .expire(key, RAG_CONFIG.streamReplayTtlSeconds)
      .exec();
  }

  async streamExists(generationId: string): Promise<boolean> {
    const count = await this.redis.exists(streamKey(generationId));
    return count > 0;
  }

  async readEventsAfterSequence(
    generationId: string,
    afterSequence: number,
  ): Promise<readonly GenerationStreamEvent[]> {
    const entries = await this.redis.xrange(streamKey(generationId), '-', '+');
    const results: GenerationStreamEvent[] = [];
    for (const [, fields] of entries) {
      const evt = parseRedisStreamEntry(fields);
      if (evt && evt.sequence > afterSequence) {
        results.push(evt);
      }
    }
    return results;
  }

  async *tailEvents(
    generationId: string,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncIterable<GenerationStreamEvent> {
    const key = streamKey(generationId);
    const reader = this.redis.duplicate();
    const onAbort = () => {
      reader.disconnect();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    let lastEntryId = '0-0';
    let lastSequence = afterSequence;

    try {
      // Initial replay of any buffered events via XRANGE.
      const existing = await reader.xrange(key, '-', '+');
      for (const [entryId, fields] of existing) {
        lastEntryId = entryId;
        const evt = parseRedisStreamEntry(fields);
        if (evt && evt.sequence > lastSequence) {
          lastSequence = evt.sequence;
          yield evt;
          if (TERMINAL_EVENT_TYPES.has(evt.type)) {
            return;
          }
        }
      }

      // Live tailing with blocking XREAD on the dedicated duplicate connection.
      while (!signal.aborted) {
        let response: [string, [string, string[]][]][] | null = null;
        try {
          response = (await reader.xread('BLOCK', 2000, 'STREAMS', key, lastEntryId)) as
            [string, [string, string[]][]][] | null;
        } catch {
          if (signal.aborted) {
            return;
          }
          throw new Error('Redis stream read failed');
        }

        if (!response) {
          continue;
        }

        for (const [, entries] of response) {
          for (const [entryId, fields] of entries) {
            lastEntryId = entryId;
            const evt = parseRedisStreamEntry(fields);
            if (evt && evt.sequence > lastSequence) {
              lastSequence = evt.sequence;
              yield evt;
              if (TERMINAL_EVENT_TYPES.has(evt.type)) {
                return;
              }
            }
          }
        }
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      try {
        await reader.quit();
      } catch {
        reader.disconnect();
      }
    }
  }

  async markAbortFlag(generationId: string, reason: StreamAbortReason): Promise<void> {
    await this.redis.set(abortFlagKey(generationId), reason, 'EX', ABORT_FLAG_TTL_SECONDS);
  }

  async getAbortFlag(generationId: string): Promise<StreamAbortReason | null> {
    const val = await this.redis.get(abortFlagKey(generationId));
    if (val === 'user_requested' || val === 'session_revoked' || val === 'account_deleting') {
      return val;
    }
    return null;
  }

  async publishStreamAbort(generationId: string, reason: StreamAbortReason): Promise<void> {
    await this.markAbortFlag(generationId, reason);
    await this.redis.publish(abortChannel(generationId), reason);
  }

  async subscribeAbort(
    generationId: string,
    onAbort: (reason: StreamAbortReason) => void,
  ): Promise<() => Promise<void>> {
    const sub = this.redis.duplicate();
    const channel = abortChannel(generationId);

    const listener = (ch: string, message: string) => {
      if (
        ch === channel &&
        (message === 'user_requested' ||
          message === 'session_revoked' ||
          message === 'account_deleting')
      ) {
        onAbort(message);
      }
    };

    sub.on('message', listener);
    await sub.subscribe(channel);

    return async () => {
      sub.off('message', listener);
      try {
        await sub.unsubscribe(channel);
        await sub.quit();
      } catch {
        sub.disconnect();
      }
    };
  }
}

/**
 * Deterministic in-memory StreamBufferPort used when REDIS_CLIENT is null (offline stub/unit tests).
 */
export class InMemoryStreamBufferAdapter implements StreamBufferPort {
  private readonly streams = new Map<string, GenerationStreamEvent[]>();
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly abortFlags = new Map<string, StreamAbortReason>();
  private readonly abortListeners = new Map<string, Set<(reason: StreamAbortReason) => void>>();

  async appendEvent(event: GenerationStreamEvent): Promise<void> {
    const list = this.streams.get(event.generationId) ?? [];
    list.push(event);
    this.streams.set(event.generationId, list);

    const pending = this.waiters.get(event.generationId);
    if (pending) {
      for (const wake of pending) {
        wake();
      }
      pending.clear();
    }
  }

  async streamExists(generationId: string): Promise<boolean> {
    return this.streams.has(generationId);
  }

  async readEventsAfterSequence(
    generationId: string,
    afterSequence: number,
  ): Promise<readonly GenerationStreamEvent[]> {
    const list = this.streams.get(generationId) ?? [];
    return list.filter((evt) => evt.sequence > afterSequence);
  }

  async *tailEvents(
    generationId: string,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncIterable<GenerationStreamEvent> {
    let lastSequence = afterSequence;

    while (!signal.aborted) {
      const list = this.streams.get(generationId) ?? [];
      const fresh = list.filter((evt) => evt.sequence > lastSequence);
      for (const evt of fresh) {
        lastSequence = evt.sequence;
        yield evt;
        if (TERMINAL_EVENT_TYPES.has(evt.type)) {
          return;
        }
      }

      if (signal.aborted) {
        return;
      }

      // Re-check before sleeping: another event (e.g., terminal `completed`) may have been
      // appended while this generator was suspended at `yield evt`.
      const latest = this.streams.get(generationId) ?? [];
      if (latest.some((evt) => evt.sequence > lastSequence)) {
        continue;
      }

      await new Promise<void>((resolve) => {
        const set = this.waiters.get(generationId) ?? new Set<() => void>();
        this.waiters.set(generationId, set);
        const onAbort = () => {
          set.delete(wake);
          resolve();
        };
        const wake = () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        };
        set.add(wake);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  async markAbortFlag(generationId: string, reason: StreamAbortReason): Promise<void> {
    this.abortFlags.set(generationId, reason);
  }

  async getAbortFlag(generationId: string): Promise<StreamAbortReason | null> {
    return this.abortFlags.get(generationId) ?? null;
  }

  async publishStreamAbort(generationId: string, reason: StreamAbortReason): Promise<void> {
    this.abortFlags.set(generationId, reason);
    const listeners = this.abortListeners.get(generationId);
    if (listeners) {
      for (const fn of listeners) {
        fn(reason);
      }
    }
  }

  async subscribeAbort(
    generationId: string,
    onAbort: (reason: StreamAbortReason) => void,
  ): Promise<() => Promise<void>> {
    const set =
      this.abortListeners.get(generationId) ?? new Set<(reason: StreamAbortReason) => void>();
    set.add(onAbort);
    this.abortListeners.set(generationId, set);

    return async () => {
      set.delete(onAbort);
      if (set.size === 0) {
        this.abortListeners.delete(generationId);
      }
    };
  }
}
