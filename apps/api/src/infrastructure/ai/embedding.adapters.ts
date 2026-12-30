/**
 * WHY ONE ROUTING ADAPTER OVER LIVE HTTP + DETERMINISTIC STUB:
 * Domain code only sees EmbeddingProviderPort. `AI_PROVIDER_MODE=stub` produces deterministic,
 * text sensitive, L2 normalized 1536 dim vectors so local Postgres + MinIO + Redis runs and CI
 * exercise the full pipeline (HNSW inserts included) with zero API keys. `live` calls OpenAI
 * or Gemini with native Node 22 `fetch`; HTTP failures are normalized into
 * NormalizedProviderException so the worker never sees vendor error shapes (or key material).
 */
import { createHash } from 'node:crypto';
import {
  EMBEDDING_VECTOR_DIMENSIONS,
  normalizeArabicSearchText,
  type AiProviderId,
} from '@ai-companion/shared';
import {
  NormalizedProviderException,
  normalizeAndValidateL2Vector1536,
  type EmbedBatchRequest,
  type EmbedBatchResult,
  type EmbeddingProviderPort,
} from '../ports/index.js';

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * WHY DETERMINISTIC HASHED BAG-OF-WORDS + CHARACTER 3-GRAMS IN STUB MODE:
 * Both Spec 0005 (note ingestion) and Spec 0006 (chat retrieval + CI rag-eval-v1.json)
 * share this generator when AI_PROVIDER_MODE=stub. Combining Arabic-normalized whole words
 * (higher weight) with character 3-grams lets English and Arabic queries retrieve relevant
 * passages across morphological inflections while keeping off-topic queries below the 0.25
 * cosine similarity floor with zero external API keys.
 */
const STUB_STOPWORDS = new Set([
  'the',
  'is',
  'are',
  'was',
  'were',
  'in',
  'on',
  'at',
  'of',
  'to',
  'for',
  'and',
  'or',
  'a',
  'an',
  'what',
  'who',
  'how',
  'why',
  'when',
  'where',
  'which',
  'did',
  'does',
  'do',
  'be',
  'by',
  'with',
  'في',
  'من',
  'علي',
  'الي',
  'عن',
  'ما',
  'هي',
  'هو',
  'ان',
  'التي',
  'الذي',
  'كم',
  'كيف',
  'هل',
  'لا',
]);

export function deterministicStubVector(text: string): number[] {
  const raw = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
  const normalized = normalizeArabicSearchText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim();

  const words = normalized.split(/\s+/).filter((w) => w.length >= 2 && !STUB_STOPWORDS.has(w));
  const addFeature = (feature: string, weight: number): void => {
    const digest = createHash('sha256').update(feature).digest();
    const index = digest.readUInt16BE(0) % EMBEDDING_VECTOR_DIMENSIONS;
    raw[index] = (raw[index] ?? 0) + weight;
  };

  for (const word of words) {
    addFeature(`w:${word}`, 2.5);
    const chars = Array.from(word);
    if (chars.length >= 3) {
      for (let i = 0; i <= chars.length - 3; i += 1) {
        addFeature(`g:${chars[i]}${chars[i + 1]}${chars[i + 2]}`, 1.0);
      }
    }
  }

  if (raw.every((v: number): boolean => v === 0)) {
    (raw as number[])[0] = 1;
  }
  return normalizeAndValidateL2Vector1536(raw);
}

export class StubEmbeddingAdapter implements EmbeddingProviderPort {
  async embedBatch(request: EmbedBatchRequest): Promise<EmbedBatchResult> {
    return {
      provider: request.credential.provider,
      model: request.model,
      dimensions: EMBEDDING_VECTOR_DIMENSIONS,
      vectors: request.texts.map((t) => deterministicStubVector(t)),
      inputTokens: request.texts.reduce((sum, t) => sum + Math.ceil(t.length / 4), 0),
    };
  }
}

function normalizeHttpFailure(provider: AiProviderId, status: number): NormalizedProviderException {
  if (status === 401 || status === 403) {
    return new NormalizedProviderException(
      'INVALID_API_KEY',
      provider,
      false,
      'Provider rejected the API key',
    );
  }
  if (status === 429) {
    return new NormalizedProviderException(
      'RATE_LIMITED',
      provider,
      true,
      'Provider rate limited the request',
    );
  }
  if (status >= 500) {
    return new NormalizedProviderException(
      'PROVIDER_UNAVAILABLE',
      provider,
      true,
      'Provider is unavailable',
    );
  }
  return new NormalizedProviderException(
    'PROVIDER_UNAVAILABLE',
    provider,
    false,
    `Provider returned HTTP ${status}`,
  );
}

async function postJson(
  provider: AiProviderId,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  outerSignal: AbortSignal,
): Promise<unknown> {
  const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    const timedOut =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw new NormalizedProviderException(
      timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE',
      provider,
      true,
      timedOut ? 'Provider request timed out' : 'Provider network error',
    );
  }
  if (!response.ok) {
    throw normalizeHttpFailure(provider, response.status);
  }
  return response.json();
}

export class OpenAiEmbeddingAdapter {
  async embedBatch(request: EmbedBatchRequest): Promise<EmbedBatchResult> {
    const json = (await postJson(
      'openai',
      'https://api.openai.com/v1/embeddings',
      { authorization: `Bearer ${request.credential.apiKey}` },
      { model: request.model, input: request.texts, encoding_format: 'float' },
      request.signal,
    )) as { data?: { index: number; embedding: number[] }[]; usage?: { prompt_tokens?: number } };

    const data = [...(json.data ?? [])].sort((a, b) => a.index - b.index);
    if (data.length !== request.texts.length) {
      throw new NormalizedProviderException(
        'PROVIDER_UNAVAILABLE',
        'openai',
        true,
        'Embedding count mismatch',
      );
    }
    return {
      provider: 'openai',
      model: request.model,
      dimensions: EMBEDDING_VECTOR_DIMENSIONS,
      vectors: data.map((d) => normalizeAndValidateL2Vector1536(d.embedding)),
      inputTokens: json.usage?.prompt_tokens ?? 0,
    };
  }
}

export class GeminiEmbeddingAdapter {
  async embedBatch(request: EmbedBatchRequest): Promise<EmbedBatchResult> {
    const taskType = request.purpose === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';
    const json = (await postJson(
      'google-gemini',
      `https://generativelanguage.googleapis.com/v1beta/models/${request.model}:batchEmbedContents`,
      { 'x-goog-api-key': request.credential.apiKey },
      {
        requests: request.texts.map((text) => ({
          model: `models/${request.model}`,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: EMBEDDING_VECTOR_DIMENSIONS,
        })),
      },
      request.signal,
    )) as { embeddings?: { values: number[] }[] };

    const embeddings = json.embeddings ?? [];
    if (embeddings.length !== request.texts.length) {
      throw new NormalizedProviderException(
        'PROVIDER_UNAVAILABLE',
        'google-gemini',
        true,
        'Embedding count mismatch',
      );
    }
    return {
      provider: 'google-gemini',
      model: request.model,
      dimensions: EMBEDDING_VECTOR_DIMENSIONS,
      vectors: embeddings.map((e) => normalizeAndValidateL2Vector1536(e.values)),
      // Gemini batchEmbedContents omits usage; the worker falls back to summed chunk token counts.
      inputTokens: 0,
    };
  }
}

export class RoutingEmbeddingAdapter implements EmbeddingProviderPort {
  private readonly openai = new OpenAiEmbeddingAdapter();
  private readonly gemini = new GeminiEmbeddingAdapter();
  private readonly stub = new StubEmbeddingAdapter();

  constructor(private readonly mode: 'stub' | 'live') {}

  embedBatch(request: EmbedBatchRequest): Promise<EmbedBatchResult> {
    if (this.mode === 'stub') {
      return this.stub.embedBatch(request);
    }
    return request.credential.provider === 'openai'
      ? this.openai.embedBatch(request)
      : this.gemini.embedBatch(request);
  }
}
