/**
 * WHY expo/fetch ReadableStream + EXPONENTIAL BACKOFF RECONNECT + 401/403 WIPE:
 * 1. Expo SDK 58's `expo/fetch` supports true streaming `Response.body.getReader()` on
 *    Android and iOS without WebSockets or polyfills.
 * 2. UTF-8 multi-byte Arabic characters can split across TCP chunks, so every read uses
 *    `TextDecoder('utf-8').decode(chunk, { stream: true })`.
 * 3. If the network drops mid-stream after `accepted` establishes a `generationId`, the client
 *    retries `GET /v1/generations/:id/events?afterSequence=N` with exponential backoff
 *    (`1000ms`, `2000ms`, `4000ms`, max 3 retries). If Redis Stream expired (`410 STREAM_EXPIRED`),
 *    it invokes `onStreamExpired` so the screen reloads authoritative messages from PostgreSQL.
 * 4. Any `401` or `403 ACCOUNT_DELETING` response aborts the reader immediately and triggers
 *    `performLocalSessionWipe` so private space data never lingers on device.
 */
import {
  apiErrorEnvelopeSchema,
  generationStreamEventSchema,
  isRetryableChatFailureCode,
  type ChatFailureCode,
  type GenerationStreamEvent,
  type StreamMessageRequest,
  type SupportedUiLanguage,
} from '@ai-companion/shared';
function readDefaultApiBaseUrl(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@/core/config/env') as { mobileEnv?: { apiBaseUrl?: string } };
    const root = mod.mobileEnv?.apiBaseUrl ?? 'http://localhost:3000';
    return `${root.replace(/\/+$/, '')}/v1`;
  } catch {
    return 'http://localhost:3000/v1';
  }
}

function readDefaultSessionCookie(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@/core/auth/auth-client') as {
      getAuthSessionCookie?: () => string;
    };
    return mod.getAuthSessionCookie?.() ?? '';
  } catch {
    return '';
  }
}

export const SSE_RECONNECT_BACKOFF_MS = [1000, 2000, 4000] as const;

const TERMINAL_TYPES = new Set<GenerationStreamEvent['type']>(['completed', 'failed', 'cancelled']);

export interface SseFetchLike {
  (input: string, init?: RequestInit): Promise<Response>;
}

async function getDefaultExpoFetch(): Promise<SseFetchLike> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo/fetch') as { fetch?: SseFetchLike };
    if (typeof mod.fetch === 'function') {
      return mod.fetch;
    }
  } catch {
    // Fallback for Node Vitest environment where expo/fetch native module is absent.
  }
  return globalThis.fetch;
}

/**
 * Pure stateful SSE data line extractor that handles arbitrary TCP chunk splits and CRLF.
 */
export function createSseEventParser(onEvent: (event: GenerationStreamEvent) => void): {
  pushText(chunkText: string): void;
  flush(): void;
} {
  let buffer = '';

  const processLines = (lines: string[]) => {
    for (const line of lines) {
      if (!line.startsWith('data:')) {
        continue;
      }
      const payload = line.slice(5).trim();
      if (payload.length === 0) {
        continue;
      }
      try {
        const parsed = generationStreamEventSchema.safeParse(JSON.parse(payload));
        if (parsed.success) {
          onEvent(parsed.data);
        }
      } catch {
        // Ignore malformed partial frames.
      }
    }
  };

  return {
    pushText(chunkText: string) {
      buffer += chunkText;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      processLines(lines);
    },
    flush() {
      if (buffer.length > 0) {
        processLines(buffer.split(/\r?\n/));
        buffer = '';
      }
    },
  };
}

export interface RunChatStreamParams {
  readonly spaceId: string;
  readonly conversationId: string;
  readonly requestBody: StreamMessageRequest;
  readonly language: SupportedUiLanguage;
  readonly signal: AbortSignal;
  readonly onEvent: (event: GenerationStreamEvent) => void;
  readonly onReconnecting: (attempt: number) => void;
  readonly onStreamExpired: () => void;
  readonly onAuthRevoked: (noticeKey: 'sessionExpired' | 'accountDeleting') => Promise<void>;
  readonly onTransportError: (error: {
    readonly errorCode: ChatFailureCode;
    readonly message: string;
    readonly retryable: boolean;
  }) => void;
  readonly fetchImpl?: SseFetchLike;
  readonly sleepImpl?: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly baseUrl?: string;
  readonly cookie?: string;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function consumeSseResponse(
  response: Response,
  signal: AbortSignal,
  onEvent: (evt: GenerationStreamEvent) => void,
): Promise<{ readonly sawTerminal: boolean }> {
  let sawTerminal = false;
  const parser = createSseEventParser((evt) => {
    if (TERMINAL_TYPES.has(evt.type)) {
      sawTerminal = true;
    }
    onEvent(evt);
  });

  if (!response.body) {
    const text = await response.text();
    parser.pushText(text);
    parser.flush();
    return { sawTerminal };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      if (value) {
        parser.pushText(decoder.decode(value, { stream: true }));
      }
    }
    parser.pushText(decoder.decode());
    parser.flush();
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }

  return { sawTerminal };
}

function buildAuthHeaders(
  language: SupportedUiLanguage,
  cookieOverride?: string,
): Record<string, string> {
  const cookie = cookieOverride ?? readDefaultSessionCookie();
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'X-App-Language': language,
  };
  if (cookie.length > 0) {
    headers['Cookie'] = cookie;
  }
  return headers;
}

function mapHttpErrorCodeToChatFailure(code: string | undefined): {
  readonly errorCode: ChatFailureCode;
  readonly retryable: boolean;
} {
  switch (code) {
    case 'BYOK_KEY_REQUIRED':
    case 'INVALID_API_KEY':
    case 'CONTENT_FILTERED':
    case 'EMBEDDING_MODEL_MISMATCH':
    case 'QUOTA_EXHAUSTED':
    case 'PROVIDER_UNAVAILABLE':
    case 'GENERATION_TIMEOUT':
    case 'RATE_LIMITED':
    case 'INTERNAL_ERROR':
      return { errorCode: code, retryable: isRetryableChatFailureCode(code) };
    default:
      return { errorCode: 'PROVIDER_UNAVAILABLE', retryable: true };
  }
}

export async function runChatStreamWithReconnect(params: RunChatStreamParams): Promise<void> {
  const fetchFn = params.fetchImpl ?? (await getDefaultExpoFetch());
  const sleepFn = params.sleepImpl ?? defaultSleep;
  const baseUrl = params.baseUrl ?? readDefaultApiBaseUrl();

  let generationId: string | null = null;
  let lastSequence = 0;

  const trackEvent = (evt: GenerationStreamEvent) => {
    if (evt.sequence > lastSequence) {
      lastSequence = evt.sequence;
    }
    generationId = evt.generationId;
    params.onEvent(evt);
  };

  // Phase 1: Initial POST .../messages/stream
  try {
    const response = await fetchFn(
      `${baseUrl}/spaces/${params.spaceId}/conversations/${params.conversationId}/messages/stream`,
      {
        method: 'POST',
        credentials: 'omit',
        headers: {
          ...buildAuthHeaders(params.language, params.cookie),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(params.requestBody),
        signal: params.signal,
      },
    );

    if (!response.ok) {
      const rawJson = await response.json().catch(() => null);
      const envelope = apiErrorEnvelopeSchema.safeParse(rawJson);
      const errCode = envelope.success ? envelope.data.code : undefined;

      if (response.status === 401 || (response.status === 403 && errCode === 'ACCOUNT_DELETING')) {
        await params.onAuthRevoked(
          errCode === 'ACCOUNT_DELETING' ? 'accountDeleting' : 'sessionExpired',
        );
        return;
      }

      const mapped = mapHttpErrorCodeToChatFailure(errCode);
      params.onTransportError({
        errorCode: mapped.errorCode,
        message: envelope.success ? envelope.data.message : `HTTP ${response.status}`,
        retryable: mapped.retryable,
      });
      return;
    }

    const { sawTerminal } = await consumeSseResponse(response, params.signal, trackEvent);
    if (sawTerminal || params.signal.aborted) {
      return;
    }
  } catch {
    if (params.signal.aborted) {
      return;
    }
    if (!generationId) {
      params.onTransportError({
        errorCode: 'PROVIDER_UNAVAILABLE',
        message: 'Connection interrupted before generation started',
        retryable: true,
      });
      return;
    }
  }

  // Phase 2: Reconnect loop via GET /v1/generations/:id/events?afterSequence=N
  if (!generationId) {
    params.onTransportError({
      errorCode: 'PROVIDER_UNAVAILABLE',
      message: 'Stream closed unexpectedly',
      retryable: true,
    });
    return;
  }

  for (let attempt = 1; attempt <= SSE_RECONNECT_BACKOFF_MS.length; attempt += 1) {
    if (params.signal.aborted) {
      return;
    }
    params.onReconnecting(attempt);
    await sleepFn(SSE_RECONNECT_BACKOFF_MS[attempt - 1]!, params.signal);
    if (params.signal.aborted) {
      return;
    }

    try {
      const replayResponse = await fetchFn(
        `${baseUrl}/generations/${generationId}/events?afterSequence=${lastSequence}`,
        {
          method: 'GET',
          credentials: 'omit',
          headers: buildAuthHeaders(params.language, params.cookie),
          signal: params.signal,
        },
      );

      if (!replayResponse.ok) {
        const rawJson = await replayResponse.json().catch(() => null);
        const envelope = apiErrorEnvelopeSchema.safeParse(rawJson);
        const errCode = envelope.success ? envelope.data.code : undefined;

        if (
          replayResponse.status === 401 ||
          (replayResponse.status === 403 && errCode === 'ACCOUNT_DELETING')
        ) {
          await params.onAuthRevoked(
            errCode === 'ACCOUNT_DELETING' ? 'accountDeleting' : 'sessionExpired',
          );
          return;
        }

        if (replayResponse.status === 410 || errCode === 'STREAM_EXPIRED') {
          params.onStreamExpired();
          return;
        }

        continue;
      }

      const { sawTerminal } = await consumeSseResponse(replayResponse, params.signal, trackEvent);
      if (sawTerminal || params.signal.aborted) {
        return;
      }
    } catch {
      if (params.signal.aborted) {
        return;
      }
    }
  }

  params.onTransportError({
    errorCode: 'PROVIDER_UNAVAILABLE',
    message: 'Could not reconnect to stream',
    retryable: true,
  });
}
