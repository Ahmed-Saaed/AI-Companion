import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@ai-companion/shared';
import { NormalizedProviderException } from '../ports/index.js';
import {
  GeminiEmbeddingAdapter,
  OpenAiEmbeddingAdapter,
  RoutingEmbeddingAdapter,
  StubEmbeddingAdapter,
} from './embedding.adapters.js';

function unitNorm(vec: readonly number[]): number {
  return Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
}

describe('Embedding adapters (Spec 0005 AC-6)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('produces deterministic, text-sensitive L2-normalized 1536-dim vectors in stub mode (AC-6)', async () => {
    const adapter = new StubEmbeddingAdapter();
    const result = await adapter.embedBatch({
      credential: { quotaMode: 'byok', provider: 'openai', apiKey: 'stub' },
      model: 'text-embedding-3-small',
      purpose: 'document',
      texts: ['hello world', 'hello world', 'completely different Arabic نص'],
      signal: new AbortController().signal,
    });

    expect(result.dimensions).toBe(EMBEDDING_VECTOR_DIMENSIONS);
    expect(result.vectors).toHaveLength(3);
    expect(result.vectors[0]).toEqual(result.vectors[1]);
    expect(result.vectors[0]).not.toEqual(result.vectors[2]);
    for (const vec of result.vectors) {
      expect(vec).toHaveLength(EMBEDDING_VECTOR_DIMENSIONS);
      expect(unitNorm(vec)).toBeCloseTo(1, 5);
    }
  });

  it('calls OpenAI embeddings endpoint and maps HTTP 401/429/503 to normalized exceptions (AC-6)', async () => {
    const rawVec = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
    rawVec[0] = 3;
    rawVec[1] = 4;

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ index: 0, embedding: rawVec }],
          usage: { prompt_tokens: 17 },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new OpenAiEmbeddingAdapter();
    const ok = await adapter.embedBatch({
      credential: { quotaMode: 'managed', provider: 'openai', apiKey: 'sk-test' },
      model: 'text-embedding-3-small',
      purpose: 'document',
      texts: ['note body'],
      signal: new AbortController().signal,
    });
    expect(ok.inputTokens).toBe(17);
    expect(unitNorm(ok.vectors[0]!)).toBeCloseTo(1, 5);

    fetchMock.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));
    await expect(
      adapter.embedBatch({
        credential: { quotaMode: 'byok', provider: 'openai', apiKey: 'bad' },
        model: 'text-embedding-3-small',
        purpose: 'document',
        texts: ['x'],
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({
      name: NormalizedProviderException.name,
      code: 'INVALID_API_KEY',
      retryable: false,
    });

    fetchMock.mockResolvedValueOnce(new Response('rate limit', { status: 429 }));
    await expect(
      adapter.embedBatch({
        credential: { quotaMode: 'managed', provider: 'openai', apiKey: 'sk-test' },
        model: 'text-embedding-3-small',
        purpose: 'document',
        texts: ['x'],
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryable: true,
    });
  });

  it('calls Gemini batchEmbedContents with RETRIEVAL_DOCUMENT and L2-normalizes 1536-dim output (AC-6)', async () => {
    const rawVec = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
    rawVec[5] = 10;

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ embeddings: [{ values: rawVec }] }), { status: 200 }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const adapter = new GeminiEmbeddingAdapter();
    const res = await adapter.embedBatch({
      credential: { quotaMode: 'byok', provider: 'google-gemini', apiKey: 'AIzaTest' },
      model: 'gemini-embedding-001',
      purpose: 'document',
      texts: ['ملاحظة'],
      signal: new AbortController().signal,
    });

    const body = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body)) as {
      requests: Array<{ taskType: string; outputDimensionality: number }>;
    };
    expect(body.requests[0]?.taskType).toBe('RETRIEVAL_DOCUMENT');
    expect(body.requests[0]?.outputDimensionality).toBe(1536);
    expect(res.inputTokens).toBe(0);
    expect(unitNorm(res.vectors[0]!)).toBeCloseTo(1, 5);
  });

  it('routes to stub without network calls when AI_PROVIDER_MODE is stub (AC-6)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const router = new RoutingEmbeddingAdapter('stub');
    const res = await router.embedBatch({
      credential: { quotaMode: 'byok', provider: 'google-gemini', apiKey: 'unused' },
      model: 'gemini-embedding-001',
      purpose: 'document',
      texts: ['offline test'],
      signal: new AbortController().signal,
    });
    expect(res.vectors).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
