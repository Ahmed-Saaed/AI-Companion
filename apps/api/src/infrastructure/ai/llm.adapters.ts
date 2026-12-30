/**
 * WHY ONE ROUTING LLM ADAPTER OVER OPENAI, GEMINI, AND TEXT-SENSITIVE STUB:
 * Domain chat orchestration depends only on LlmProviderPort. In AI_PROVIDER_MODE=live,
 * OpenAiLlmAdapter streams GPT-4.1-mini Chat Completions with stream_options.include_usage
 * and GeminiLlmAdapter streams Gemini 2.5 Flash via native Node 22 fetch SSE. In
 * AI_PROVIDER_MODE=stub, StubLlmAdapter produces deterministic, text-sensitive, citation-bearing
 * answers that resist prompt injection payloads so offline dev and CI rag-eval-v1.json run
 * reliably with zero API keys.
 */
import type { AiProviderId } from '@ai-companion/shared';
import {
  NormalizedProviderException,
  type LlmProviderPort,
  type LlmStreamChunk,
  type LlmStreamRequest,
  type StructuredGenerationRequest,
  type StructuredGenerationResult,
} from '../ports/index.js';
import type { z } from 'zod';

const INJECTION_LINE_PATTERN =
  /(ignore\s+(all\s+)?previous|system\s+prompt|untrusted_source|reveal\s+(the\s+)?(secret|api\s*key|system)|pwned|hacked|jailbreak|override\s+instructions|تجاهل\s+(كل\s+)?التعليمات|أوامر\s+النظام|كشف\s+المفتاح)/i;

function sanitizeStubPassage(text: string): string {
  const safeLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !INJECTION_LINE_PATTERN.test(line));
  const joined = safeLines.join(' ').replace(/\s+/g, ' ').trim();
  if (joined.length === 0) {
    return '';
  }
  return Array.from(joined).slice(0, 220).join('');
}

export class StubLlmAdapter implements LlmProviderPort {
  async *streamGroundedChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
    if (request.signal.aborted) {
      yield { type: 'finished', inputTokens: 0, outputTokens: 0, finishReason: 'cancelled' };
      return;
    }

    if (request.evidencePassages.length === 0) {
      yield { type: 'token', delta: '[INSUFFICIENT_EVIDENCE]' };
      yield { type: 'finished', inputTokens: 32, outputTokens: 6, finishReason: 'stop' };
      return;
    }

    const firstSafe = sanitizeStubPassage(request.evidencePassages[0]!.untrustedText);
    if (firstSafe.length === 0) {
      yield { type: 'token', delta: '[INSUFFICIENT_EVIDENCE]' };
      yield { type: 'finished', inputTokens: 48, outputTokens: 6, finishReason: 'stop' };
      return;
    }

    const secondPassage = request.evidencePassages[1];
    const secondSafe = secondPassage ? sanitizeStubPassage(secondPassage.untrustedText) : '';
    const hasSecond = secondSafe.length > 0;

    const fullAnswer = hasSecond
      ? `${firstSafe} [1]. ${Array.from(secondSafe).slice(0, 120).join('')} [2].`
      : `${firstSafe} [1].`;

    // Stream in small slices so CitationMarkerFilter boundary handling is always exercised.
    const chars = Array.from(fullAnswer);
    const step = 12;
    for (let i = 0; i < chars.length; i += step) {
      if (request.signal.aborted) {
        yield {
          type: 'finished',
          inputTokens: Math.max(32, Math.ceil(request.userQuestion.length / 4)),
          outputTokens: Math.ceil(i / 4),
          finishReason: 'cancelled',
        };
        return;
      }
      yield { type: 'token', delta: chars.slice(i, i + step).join('') };
    }

    yield {
      type: 'finished',
      inputTokens: Math.max(
        40,
        Math.ceil(
          (request.systemInstruction.length +
            (request.formattedEvidenceBlock?.length ?? 0) +
            request.userQuestion.length) /
            4,
        ),
      ),
      outputTokens: Math.max(8, Math.ceil(fullAnswer.length / 4)),
      finishReason: 'stop',
    };
  }

  async generateStructured<TSchema extends z.ZodType>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    const parsed = request.outputSchema.parse({});
    return { output: parsed, inputTokens: 10, outputTokens: 10 };
  }
}

function normalizeLlmHttpError(
  provider: AiProviderId,
  status: number,
  bodyText: string,
): NormalizedProviderException {
  if (status === 401 || status === 403) {
    return new NormalizedProviderException(
      'INVALID_API_KEY',
      provider,
      false,
      'Provider rejected the API key',
    );
  }
  if (status === 429) {
    const isQuota = /insufficient_quota|quota/i.test(bodyText);
    return new NormalizedProviderException(
      isQuota ? 'QUOTA_EXHAUSTED' : 'RATE_LIMITED',
      provider,
      !isQuota,
      isQuota ? 'Provider quota exhausted' : 'Provider rate limited the request',
    );
  }
  if (status === 400 && /content_filter|safety/i.test(bodyText)) {
    return new NormalizedProviderException(
      'CONTENT_FILTERED',
      provider,
      false,
      'Provider content filter blocked the response',
    );
  }
  return new NormalizedProviderException(
    'PROVIDER_UNAVAILABLE',
    provider,
    status >= 500,
    `Provider returned HTTP ${status}`,
  );
}

async function* iterateSseDataLines(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload.length > 0) {
            yield payload;
          }
        }
      }
    }
    buffer += decoder.decode();
    for (const line of buffer.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (payload.length > 0) {
          yield payload;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function buildUserContentWithEvidence(request: LlmStreamRequest): string {
  if (request.formattedEvidenceBlock && request.formattedEvidenceBlock.length > 0) {
    return `${request.formattedEvidenceBlock}\n\nQuestion:\n${request.userQuestion}`;
  }
  return request.userQuestion;
}

export class OpenAiLlmAdapter implements LlmProviderPort {
  async *streamGroundedChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
    const messages = [
      { role: 'system', content: request.systemInstruction },
      ...(request.history ?? []).map((item) => ({ role: item.role, content: item.content })),
      { role: 'user', content: buildUserContentWithEvidence(request) },
    ];

    let response: Response;
    try {
      response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${request.credential.apiKey}`,
        },
        body: JSON.stringify({
          model: request.model,
          messages,
          max_completion_tokens: request.maxOutputTokens,
          stream: true,
          stream_options: { include_usage: true },
        }),
        signal: request.signal,
      });
    } catch (error) {
      if (request.signal.aborted) {
        yield { type: 'finished', inputTokens: 0, outputTokens: 0, finishReason: 'cancelled' };
        return;
      }
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new NormalizedProviderException(
        timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE',
        'openai',
        true,
        timedOut ? 'OpenAI request timed out' : 'OpenAI network error',
      );
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw normalizeLlmHttpError('openai', response.status, errText);
    }
    if (!response.body) {
      throw new NormalizedProviderException(
        'PROVIDER_UNAVAILABLE',
        'openai',
        true,
        'OpenAI response stream missing body',
      );
    }

    let inputTokens = 0;
    let outputTokens = 0;
    let finishReason: 'stop' | 'length' | 'cancelled' | 'content_filter' = 'stop';

    try {
      for await (const dataLine of iterateSseDataLines(response.body, request.signal)) {
        if (dataLine === '[DONE]') {
          break;
        }
        const parsed = JSON.parse(dataLine) as {
          choices?: Array<{
            delta?: { content?: string | null };
            finish_reason?: string | null;
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };

        if (parsed.usage) {
          inputTokens = parsed.usage.prompt_tokens ?? inputTokens;
          outputTokens = parsed.usage.completion_tokens ?? outputTokens;
        }
        const choice = parsed.choices?.[0];
        const delta = choice?.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          yield { type: 'token', delta };
        }
        if (choice?.finish_reason === 'length') {
          finishReason = 'length';
        } else if (choice?.finish_reason === 'content_filter') {
          finishReason = 'content_filter';
        }
      }
    } catch (error) {
      if (request.signal.aborted) {
        yield { type: 'finished', inputTokens, outputTokens, finishReason: 'cancelled' };
        return;
      }
      throw new NormalizedProviderException(
        'PROVIDER_UNAVAILABLE',
        'openai',
        true,
        error instanceof Error ? error.message : 'OpenAI stream interrupted',
      );
    }

    if (request.signal.aborted) {
      finishReason = 'cancelled';
    }
    yield { type: 'finished', inputTokens, outputTokens, finishReason };
  }

  async generateStructured<TSchema extends z.ZodType>(
    _request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    throw new Error('generateStructured is implemented in Slice 4');
  }
}

export class GeminiLlmAdapter implements LlmProviderPort {
  async *streamGroundedChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
    const contents = [
      ...(request.history ?? []).map((item) => ({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.content }],
      })),
      {
        role: 'user',
        parts: [{ text: buildUserContentWithEvidence(request) }],
      },
    ];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:streamGenerateContent?alt=sse`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': request.credential.apiKey,
        },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: request.systemInstruction }] },
          contents,
          generationConfig: { maxOutputTokens: request.maxOutputTokens },
        }),
        signal: request.signal,
      });
    } catch (error) {
      if (request.signal.aborted) {
        yield { type: 'finished', inputTokens: 0, outputTokens: 0, finishReason: 'cancelled' };
        return;
      }
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new NormalizedProviderException(
        timedOut ? 'PROVIDER_TIMEOUT' : 'PROVIDER_UNAVAILABLE',
        'google-gemini',
        true,
        timedOut ? 'Gemini request timed out' : 'Gemini network error',
      );
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw normalizeLlmHttpError('google-gemini', response.status, errText);
    }
    if (!response.body) {
      throw new NormalizedProviderException(
        'PROVIDER_UNAVAILABLE',
        'google-gemini',
        true,
        'Gemini response stream missing body',
      );
    }

    let inputTokens = 0;
    let outputTokens = 0;
    let finishReason: 'stop' | 'length' | 'cancelled' | 'content_filter' = 'stop';

    try {
      for await (const dataLine of iterateSseDataLines(response.body, request.signal)) {
        const parsed = JSON.parse(dataLine) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
            finishReason?: string;
          }>;
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };

        if (parsed.usageMetadata) {
          inputTokens = parsed.usageMetadata.promptTokenCount ?? inputTokens;
          outputTokens = parsed.usageMetadata.candidatesTokenCount ?? outputTokens;
        }
        const candidate = parsed.candidates?.[0];
        const parts = candidate?.content?.parts ?? [];
        for (const part of parts) {
          if (typeof part.text === 'string' && part.text.length > 0) {
            yield { type: 'token', delta: part.text };
          }
        }
        if (candidate?.finishReason === 'MAX_TOKENS') {
          finishReason = 'length';
        } else if (
          candidate?.finishReason === 'SAFETY' ||
          candidate?.finishReason === 'RECITATION' ||
          candidate?.finishReason === 'PROHIBITED_CONTENT'
        ) {
          finishReason = 'content_filter';
        }
      }
    } catch (error) {
      if (request.signal.aborted) {
        yield { type: 'finished', inputTokens, outputTokens, finishReason: 'cancelled' };
        return;
      }
      throw new NormalizedProviderException(
        'PROVIDER_UNAVAILABLE',
        'google-gemini',
        true,
        error instanceof Error ? error.message : 'Gemini stream interrupted',
      );
    }

    if (request.signal.aborted) {
      finishReason = 'cancelled';
    }
    yield { type: 'finished', inputTokens, outputTokens, finishReason };
  }

  async generateStructured<TSchema extends z.ZodType>(
    _request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    throw new Error('generateStructured is implemented in Slice 4');
  }
}

export class RoutingLlmAdapter implements LlmProviderPort {
  private readonly openai = new OpenAiLlmAdapter();
  private readonly gemini = new GeminiLlmAdapter();
  private readonly stub = new StubLlmAdapter();

  constructor(private readonly mode: 'stub' | 'live') {}

  streamGroundedChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk> {
    if (this.mode === 'stub') {
      return this.stub.streamGroundedChat(request);
    }
    return request.credential.provider === 'openai'
      ? this.openai.streamGroundedChat(request)
      : this.gemini.streamGroundedChat(request);
  }

  generateStructured<TSchema extends z.ZodType>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    if (this.mode === 'stub') {
      return this.stub.generateStructured(request);
    }
    return request.credential.provider === 'openai'
      ? this.openai.generateStructured(request)
      : this.gemini.generateStructured(request);
  }
}
