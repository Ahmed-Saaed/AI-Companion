import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  EMBEDDING_VECTOR_DIMENSIONS,
  normalizeArabicSearchText,
  SEARCH_CONFIG,
} from '@ai-companion/shared';
import {
  NormalizedProviderException,
  type EmbeddingProviderPort,
  type VectorRetrievalPort,
} from '../../infrastructure/ports/index.js';
import { fuseHybridRetrievalResults } from '../../infrastructure/retrieval/postgres-hybrid-retrieval.adapter.js';
import { RedisOrMemoryThrottlerStorage } from '../auth/user-throttler.js';
import {
  buildQueryEmbeddingCacheKey,
  RedisQueryEmbeddingCache,
} from './redis-query-embedding-cache.js';
import { buildSearchExcerpt } from './search-excerpt.js';
import { SearchService } from './search.service.js';

function makeUnitVector(seed = 0.025): number[] {
  const vec = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(seed);
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  return vec.map((v) => v / norm);
}

describe('buildSearchExcerpt (Spec 0009 AC-4)', () => {
  it('highlights Arabic diacritics, Alef variants, Teh Marbuta, and Alef Maksura with exact UTF-16 offsets', () => {
    const content = 'إنَّ مَعْرِفَةَ التَّارِيخِ فِي الإِسْلَامِ تَعْتَمِدُ عَلَى النَّقْدِ المَنْهَجِيِّ.';
    const rawQuery = 'الاسلام معرفة';
    const { excerpt, highlights } = buildSearchExcerpt(
      content,
      rawQuery,
      normalizeArabicSearchText(rawQuery),
    );

    expect(highlights.length).toBeGreaterThanOrEqual(2);
    const slices = highlights.map((h) => excerpt.slice(h.start, h.end));
    expect(slices.some((s) => s.includes('مَعْرِفَةَ'))).toBe(true);
    expect(slices.some((s) => s.includes('الإِسْلَامِ'))).toBe(true);

    // Verify strict UTF-16 bounds and non-overlapping order
    for (let i = 0; i < highlights.length; i++) {
      const h = highlights[i]!;
      expect(h.start).toBeGreaterThanOrEqual(0);
      expect(h.end).toBeGreaterThan(h.start);
      expect(h.end).toBeLessThanOrEqual(excerpt.length);
      if (i > 0) {
        expect(h.start).toBeGreaterThan(highlights[i - 1]!.end);
      }
    }
  });

  it('handles NFKC Arabic presentation forms and collapsed whitespace accurately', () => {
    const content = 'الـعـصـبـيـة   \n\t  تُقَوِّي الدَّوْلَةَ';
    const rawQuery = 'العصبية تقوي';
    const { excerpt, highlights } = buildSearchExcerpt(
      content,
      rawQuery,
      normalizeArabicSearchText(rawQuery),
    );

    expect(highlights.length).toBeGreaterThanOrEqual(2);
    expect(excerpt.slice(highlights[0]!.start, highlights[0]!.end)).toContain('الـعـصـبـيـة');
  });

  it('centers a ~280 char window around matches and returns empty highlights for pure semantic hits', () => {
    const longPrefix = 'Background context sentence repeated. '.repeat(12);
    const target = 'Spaced repetition schedules active recall right before forgetting.';
    const longSuffix = ' Trailing commentary follows here. '.repeat(10);
    const full = `${longPrefix}${target}${longSuffix}`;

    const matched = buildSearchExcerpt(full, 'spaced repetition', 'spaced repetition');
    expect(matched.excerpt.startsWith('...')).toBe(true);
    expect(matched.excerpt.endsWith('...')).toBe(true);
    expect(matched.excerpt.length).toBeLessThanOrEqual(SEARCH_CONFIG.excerptMaxChars + 40);
    expect(matched.highlights.length).toBeGreaterThan(0);

    const semanticOnly = buildSearchExcerpt(
      full,
      'completely unrelated words',
      'completely unrelated words',
    );
    expect(semanticOnly.highlights).toEqual([]);
    expect(semanticOnly.excerpt.startsWith('Background')).toBe(true);
  });

  it('highlights double-quoted exact phrases, preserves UTF-16 surrogate pairs, and handles empty content', () => {
    expect(buildSearchExcerpt('', 'test', 'test')).toEqual({ excerpt: '', highlights: [] });

    const withEmoji = `${'Intro text. '.repeat(25)}📚 "active recall" works best when practiced daily. ${'More text. '.repeat(25)}`;
    const res = buildSearchExcerpt(withEmoji, '"active recall"', 'active recall');
    expect(res.highlights.length).toBeGreaterThanOrEqual(1);
    const matchedText = res.highlights.map((h) => res.excerpt.slice(h.start, h.end)).join(' ');
    expect(matchedText.toLowerCase()).toContain('active recall');
    // Verify no lone UTF-16 surrogates were created by window slicing
    expect(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(res.excerpt),
    ).toBe(false);
  });
});

describe('fuseHybridRetrievalResults (Spec 0009 AC-3, AC-9)', () => {
  it('assigns both/semantic/exact matchType and breaks ties by semanticDistance, lexicalRank, then chunkId', () => {
    const fused = fuseHybridRetrievalResults(
      [
        {
          chunkId: 'chunk-b',
          documentId: 'doc-1',
          documentTitle: 'Book A',
          documentFormat: 'pdf',
          ordinal: 2,
          content: 'Semantic and exact hit',
          pageNumber: 10,
          pageEnd: 11,
          chapterTitle: 'Ch 1',
          sectionPath: 'Ch 1',
          semanticDistance: 0.22,
        },
        {
          chunkId: 'chunk-ar',
          documentId: 'doc-2',
          documentTitle: 'المقدمة',
          documentFormat: 'epub',
          ordinal: 5,
          content: 'العصبية أساس قيام الدول',
          pageNumber: 24,
          pageEnd: null,
          chapterTitle: 'الفصل الثاني',
          sectionPath: 'الفصل الثاني',
          semanticDistance: 0.18,
        },
      ],
      [
        {
          chunkId: 'chunk-b',
          documentId: 'doc-1',
          documentTitle: 'Book A',
          documentFormat: 'pdf',
          ordinal: 2,
          content: 'Semantic and exact hit',
          pageNumber: 10,
          pageEnd: 11,
          chapterTitle: 'Ch 1',
          sectionPath: 'Ch 1',
          lexicalScore: 0.9,
        },
        {
          chunkId: 'chunk-lex',
          documentId: 'doc-3',
          documentTitle: 'Notes.md',
          documentFormat: 'md',
          ordinal: 0,
          content: 'Exact only hit',
          pageNumber: null,
          pageEnd: null,
          chapterTitle: null,
          sectionPath: null,
          lexicalScore: 0.5,
        },
      ],
      10,
    );

    expect(fused[0]!.chunkId).toBe('chunk-b');
    expect(fused[0]!.matchType).toBe('both');
    expect(fused[0]!.chapterTitle).toBe('Ch 1');
    expect(fused[0]!.documentFormat).toBe('pdf');

    // Cross-lingual Arabic semantic hit has lower semanticDistance than exact-only hit with same single-list RRF rank 2
    expect(fused[1]!.chunkId).toBe('chunk-ar');
    expect(fused[1]!.matchType).toBe('semantic');
    expect(fused[2]!.chunkId).toBe('chunk-lex');
    expect(fused[2]!.matchType).toBe('exact');
  });
});

describe('RedisQueryEmbeddingCache & RedisOrMemoryThrottlerStorage fail-open (Spec 0009 AC-5)', () => {
  it('hashes lowercased normalized query without storing raw query in key and fails open on Redis errors', async () => {
    const k1 = buildQueryEmbeddingCacheKey('text-embedding-3-small', 'Spaced  REPETITION');
    const k2 = buildQueryEmbeddingCacheKey('text-embedding-3-small', 'spaced repetition');
    expect(k1).toBe(k2);
    expect(k1.startsWith('search:qvec:')).toBe(true);
    expect(k1).not.toContain('spaced');

    const failingRedis = {
      get: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      set: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      incr: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      pttl: vi.fn(),
      pexpire: vi.fn(),
    };

    const cache = new RedisQueryEmbeddingCache(failingRedis as never);
    await expect(cache.get('text-embedding-3-small', 'query')).resolves.toBeNull();
    await expect(
      cache.set('text-embedding-3-small', 'query', makeUnitVector()),
    ).resolves.toBeUndefined();

    const throttler = new RedisOrMemoryThrottlerStorage(failingRedis as never);
    const res = await throttler.increment('user:u1', 60_000, 30, 60_000, 'default');
    expect(res.totalHits).toBe(1);
    expect(res.isBlocked).toBe(false);
  });

  it('returns null on corrupt Redis vector payloads and fails open on 250ms Redis timeout', async () => {
    const corruptRedis = {
      get: vi.fn().mockResolvedValue('{"not":"an-array"}'),
      set: vi.fn().mockResolvedValue('OK'),
    };
    const corruptCache = new RedisQueryEmbeddingCache(corruptRedis as never);
    await expect(
      corruptCache.get('text-embedding-3-small', 'spaced repetition'),
    ).resolves.toBeNull();

    vi.useFakeTimers();
    try {
      const hangingRedis = {
        get: vi.fn(() => new Promise<string | null>(() => undefined)),
        set: vi.fn(() => new Promise<string>(() => undefined)),
      };
      const hangingCache = new RedisQueryEmbeddingCache(hangingRedis as never);
      const pending = hangingCache.get('text-embedding-3-small', 'spaced repetition');
      await vi.advanceTimersByTimeAsync(SEARCH_CONFIG.queryEmbeddingCacheTimeoutMs + 10);
      await expect(pending).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SearchService orchestration (Spec 0009 AC-2, AC-5)', () => {
  function createMockDb(options: {
    space?: { id: string; embeddingProvider: string; embeddingModel: string } | null;
    indexedCount?: number;
    processingCount?: number;
  }) {
    const insertedUsage: unknown[] = [];
    let selectCall = 0;

    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            selectCall += 1;
            if (selectCall === 1) {
              return {
                limit: vi.fn().mockResolvedValue(options.space ? [options.space] : []),
              };
            }
            return Promise.resolve([
              {
                indexedCount: options.indexedCount ?? 2,
                processingCount: options.processingCount ?? 0,
              },
            ]);
          }),
        })),
      })),
      insert: vi.fn(() => ({
        values: vi.fn((vals: unknown) => {
          insertedUsage.push(vals);
          return {
            onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
          };
        }),
      })),
    };

    return {
      dbService: { getDb: () => db } as never,
      insertedUsage,
    };
  }

  it('throws 404 SPACE_NOT_FOUND for unowned or missing space', async () => {
    const { dbService } = createMockDb({ space: null });
    const service = new SearchService(
      dbService,
      { resolveEmbeddingCredential: vi.fn() } as never,
      new RedisQueryEmbeddingCache(null),
      { embedBatch: vi.fn() } as never,
      { searchHybrid: vi.fn() } as never,
    );

    await expect(
      service.searchSpace('user-b', '550e8400-e29b-41d4-a716-446655440000', {
        query: 'asabiyyah',
        mode: 'hybrid',
        limit: 20,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('skips embedding and usage_ledger in exact mode and on Redis cache hits', async () => {
    const vec = makeUnitVector();
    const store = new Map<string, string>();
    const fakeRedis = {
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      }),
    };
    const cache = new RedisQueryEmbeddingCache(fakeRedis as never);
    const embedBatch = vi.fn().mockResolvedValue({ vectors: [vec], inputTokens: 0 });
    const searchHybrid = vi.fn().mockResolvedValue([]);

    // 1. Exact mode: zero embedBatch, zero usage_ledger
    const exactEnv = createMockDb({
      space: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        embeddingProvider: 'google-gemini',
        embeddingModel: 'gemini-embedding-001',
      },
    });
    const exactService = new SearchService(
      exactEnv.dbService,
      {
        resolveEmbeddingCredential: vi.fn().mockResolvedValue({
          aiMode: 'live',
          credential: { quotaMode: 'byok', provider: 'google-gemini', apiKey: 'k' },
        }),
      } as never,
      cache,
      { embedBatch } as unknown as EmbeddingProviderPort,
      { searchHybrid } as unknown as VectorRetrievalPort,
    );

    const exactRes = await exactService.searchSpace('u1', '550e8400-e29b-41d4-a716-446655440000', {
      query: 'exact phrase',
      mode: 'exact',
      limit: 10,
    });
    expect(exactRes.queryModeUsed).toBe('exact');
    expect(embedBatch).not.toHaveBeenCalled();
    expect(exactEnv.insertedUsage).toHaveLength(0);

    // 2. First hybrid call in live mode: embeds, caches, writes usage_ledger with Gemini token fallback
    const hybrid1 = createMockDb({
      space: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        embeddingProvider: 'google-gemini',
        embeddingModel: 'gemini-embedding-001',
      },
    });
    const hybridService1 = new SearchService(
      hybrid1.dbService,
      {
        resolveEmbeddingCredential: vi.fn().mockResolvedValue({
          aiMode: 'live',
          credential: { quotaMode: 'byok', provider: 'google-gemini', apiKey: 'k' },
        }),
      } as never,
      cache,
      { embedBatch } as unknown as EmbeddingProviderPort,
      { searchHybrid } as unknown as VectorRetrievalPort,
    );
    await hybridService1.searchSpace('u1', '550e8400-e29b-41d4-a716-446655440000', {
      query: 'Memory Systems',
      mode: 'hybrid',
      limit: 10,
    });
    expect(embedBatch).toHaveBeenCalledTimes(1);
    expect(hybrid1.insertedUsage).toHaveLength(1);
    expect((hybrid1.insertedUsage[0] as { inputTokens: number }).inputTokens).toBe(
      Math.max(1, Math.ceil('Memory Systems'.length / 4)),
    );

    // 3. Second hybrid call with different ASCII casing & format filter: cache hit, zero second embedBatch
    const hybrid2 = createMockDb({
      space: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        embeddingProvider: 'google-gemini',
        embeddingModel: 'gemini-embedding-001',
      },
    });
    const hybridService2 = new SearchService(
      hybrid2.dbService,
      {
        resolveEmbeddingCredential: vi.fn().mockResolvedValue({
          aiMode: 'live',
          credential: { quotaMode: 'byok', provider: 'google-gemini', apiKey: 'k' },
        }),
      } as never,
      cache,
      { embedBatch } as unknown as EmbeddingProviderPort,
      { searchHybrid } as unknown as VectorRetrievalPort,
    );
    await hybridService2.searchSpace('u1', '550e8400-e29b-41d4-a716-446655440000', {
      query: 'memory systems',
      mode: 'hybrid',
      limit: 10,
      filters: { formats: ['book'] },
    });
    expect(embedBatch).toHaveBeenCalledTimes(1);
    expect(hybrid2.insertedUsage).toHaveLength(0);
  });

  it('propagates 409 BYOK_KEY_REQUIRED and degrades cleanly to exact on runtime embedding timeout', async () => {
    const byokEnv = createMockDb({
      space: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      },
    });
    const byokService = new SearchService(
      byokEnv.dbService,
      {
        resolveEmbeddingCredential: vi
          .fn()
          .mockRejectedValue(
            new ConflictException({ code: 'BYOK_KEY_REQUIRED', message: 'Key required' }),
          ),
      } as never,
      new RedisQueryEmbeddingCache(null),
      { embedBatch: vi.fn() } as never,
      { searchHybrid: vi.fn() } as never,
    );
    await expect(
      byokService.searchSpace('u1', '550e8400-e29b-41d4-a716-446655440000', {
        query: 'spaced repetition',
        mode: 'hybrid',
        limit: 10,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    // Timeout degrades cleanly to exact mode
    const timeoutEnv = createMockDb({
      space: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      },
    });
    const searchHybrid = vi.fn().mockResolvedValue([]);
    const timeoutService = new SearchService(
      timeoutEnv.dbService,
      {
        resolveEmbeddingCredential: vi.fn().mockResolvedValue({
          aiMode: 'live',
          credential: { quotaMode: 'managed', provider: 'openai', apiKey: 'k' },
        }),
      } as never,
      new RedisQueryEmbeddingCache(null),
      {
        embedBatch: vi
          .fn()
          .mockRejectedValue(
            new NormalizedProviderException('PROVIDER_TIMEOUT', 'openai', true, 'Timeout'),
          ),
      } as unknown as EmbeddingProviderPort,
      { searchHybrid } as unknown as VectorRetrievalPort,
    );

    const degraded = await timeoutService.searchSpace(
      'u1',
      '550e8400-e29b-41d4-a716-446655440000',
      {
        query: 'spaced repetition',
        mode: 'hybrid',
        limit: 10,
      },
    );
    expect(degraded.degradedToExact).toBe(true);
    expect(degraded.queryModeUsed).toBe('exact');
    expect(searchHybrid).toHaveBeenCalledWith(expect.objectContaining({ mode: 'exact' }));
  });

  it('short-circuits spaces with zero indexed documents without calling embedding or retrieval (AC-2, AC-5)', async () => {
    const emptyEnv = createMockDb({
      space: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      },
      indexedCount: 0,
      processingCount: 2,
    });
    const embedBatch = vi.fn();
    const searchHybrid = vi.fn();
    const service = new SearchService(
      emptyEnv.dbService,
      { resolveEmbeddingCredential: vi.fn() } as never,
      new RedisQueryEmbeddingCache(null),
      { embedBatch } as unknown as EmbeddingProviderPort,
      { searchHybrid } as unknown as VectorRetrievalPort,
    );

    const res = await service.searchSpace('u1', '550e8400-e29b-41d4-a716-446655440000', {
      query: 'spaced repetition',
      mode: 'hybrid',
      limit: 20,
    });

    expect(res.indexedDocumentCount).toBe(0);
    expect(res.processingDocumentCount).toBe(2);
    expect(res.results).toEqual([]);
    expect(embedBatch).not.toHaveBeenCalled();
    expect(searchHybrid).not.toHaveBeenCalled();
  });
});
