import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  EMBEDDING_VECTOR_DIMENSIONS,
  apiErrorEnvelopeSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from '@ai-companion/shared';
import {
  CREDENTIAL_VAULT_PORT,
  LLM_PROVIDER_PORT,
  OBJECT_STORAGE_PORT,
  STREAM_BUFFER_PORT,
  normalizeAndValidateL2Vector1536,
  normalizeArabicSearchText,
  type CredentialVaultPort,
  type LlmProviderPort,
  type ObjectStoragePort,
  type StreamBufferPort,
} from './infrastructure/ports/index.js';
import { createApiApplication } from './main.js';
import { bootstrapWorkerContext } from './worker.js';

describe('AI Companion NestJS 12 Fastify modular monolith scaffold', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createApiApplication();
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /health liveness outside /v1 matching shared Zod contract', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    const parsed = healthResponseSchema.parse(response.json());
    expect(parsed.status).toBe('ok');
    expect(parsed.service).toBe('ai-companion-api');
  });

  it('serves /ready confirming all 10 Symbol vendor ports and database check resolve via DI', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/ready',
    });

    expect(response.statusCode).toBe(200);
    const parsed = readinessResponseSchema.parse(response.json());
    expect(parsed.status).toBe('ok');
    expect(Object.keys(parsed.checks)).toHaveLength(11);
    expect(parsed.checks['database']).toBe('stub');
    for (const checkStatus of Object.values(parsed.checks)) {
      expect(checkStatus).toBe('stub');
    }
  });

  it('normalizes unknown routes into typed ApiErrorEnvelope without stack trace leaks', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/v1/non-existent-route',
    });

    expect(response.statusCode).toBe(404);
    const parsed = apiErrorEnvelopeSchema.parse(response.json());
    expect(parsed.requestId.length).toBeGreaterThan(0);
  });

  it('encrypts BYOK keys with AES-256-GCM envelope AAD and rejects cross-user tampering', async () => {
    const vault = app.get<CredentialVaultPort>(CREDENTIAL_VAULT_PORT);
    const envelope = await vault.encryptByokSecret({
      userId: 'user_1',
      keyRecordId: 'key_abc',
      provider: 'google-gemini',
      plaintextApiKey: 'AIzaSyTestSecretKeyValue',
    });

    const roundtrip = await vault.decryptByokSecret({
      userId: 'user_1',
      keyRecordId: 'key_abc',
      provider: 'google-gemini',
      envelope,
    });
    expect(roundtrip).toBe('AIzaSyTestSecretKeyValue');

    await expect(
      vault.decryptByokSecret({
        userId: 'user_2_attacker',
        keyRecordId: 'key_abc',
        provider: 'google-gemini',
        envelope,
      }),
    ).rejects.toThrow();
  });

  it('L2 normalizes 1536-dim vectors and strips Arabic diacritics/alef variants', () => {
    const raw = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
    raw[0] = 3;
    raw[1] = 4;
    const normalized = normalizeAndValidateL2Vector1536(raw);
    expect(normalized[0]).toBeCloseTo(0.6, 6);
    expect(normalized[1]).toBeCloseTo(0.8, 6);

    const arabicNormalized = normalizeArabicSearchText('إِنَّ الْمَعْرِفَةَ قُوَّةٌ فِي الْكِتَابَةِ');
    expect(arabicNormalized).toBe('ان المعرفه قوه في الكتابه');
  });

  it('initializes and tears down the headless background worker context cleanly', async () => {
    await expect(bootstrapWorkerContext({ exitAfterInit: true })).resolves.toBeUndefined();
  });

  it('honors AbortSignal cancellation in LlmProviderPort, replays SSE events after sequence cursor, and signs Android public storage URLs', async () => {
    // covers: Spec 0001 SSE sequence cursor replay, cancellation, and Android emulator storage URL split
    const llmPort = app.get<LlmProviderPort>(LLM_PROVIDER_PORT);
    const abortController = new AbortController();
    abortController.abort();

    const chunks = [];
    for await (const chunk of llmPort.streamGroundedChat({
      credential: {
        quotaMode: 'managed',
        provider: 'openai',
        apiKey: 'stub',
      },
      model: 'gpt-4.1-mini',
      systemInstruction: 'Answer from sources only',
      userQuestion: 'What is the main thesis?',
      evidencePassages: [],
      maxOutputTokens: 256,
      signal: abortController.signal,
    })) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual([
      { type: 'finished', inputTokens: 0, outputTokens: 0, finishReason: 'cancelled' },
    ]);

    const streamBuffer = app.get<StreamBufferPort>(STREAM_BUFFER_PORT);
    await streamBuffer.appendEvent({
      eventId: 'e1',
      generationId: 'gen_replay_1',
      sequence: 1,
      type: 'token',
      data: { delta: 'First ' },
    });
    await streamBuffer.appendEvent({
      eventId: 'e2',
      generationId: 'gen_replay_1',
      sequence: 2,
      type: 'token',
      data: { delta: 'Second' },
    });

    const replayed = await streamBuffer.readEventsAfterSequence('gen_replay_1', 1);
    expect(replayed).toHaveLength(1);
    expect(replayed[0]?.sequence).toBe(2);

    const storagePort = app.get<ObjectStoragePort>(OBJECT_STORAGE_PORT);
    const presigned = await storagePort.createPresignedUpload({
      objectKey: 'spaces/sp_1/books/doc_1.pdf',
      contentType: 'application/pdf',
      exactByteLength: 4096,
      expiresInSeconds: 300,
    });
    expect(presigned.method).toBe('PUT');
    expect(presigned.uploadUrl).toContain('10.0.2.2:9000');
  });

  it('returns HTTP 503 SERVICE_UNAVAILABLE on /api/auth/*, /v1/me, and /v1/spaces in ADAPTER_MODE=stub (Spec 0004 AC-4)', async () => {
    const authRes = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
    });
    expect(authRes.statusCode).toBe(503);
    expect(apiErrorEnvelopeSchema.parse(authRes.json()).code).toBe('SERVICE_UNAVAILABLE');

    const meRes = await app.inject({
      method: 'GET',
      url: '/v1/me',
    });
    expect(meRes.statusCode).toBe(503);
    expect(apiErrorEnvelopeSchema.parse(meRes.json()).code).toBe('SERVICE_UNAVAILABLE');

    const spacesRes = await app.inject({
      method: 'GET',
      url: '/v1/spaces',
    });
    expect(spacesRes.statusCode).toBe(503);
    expect(apiErrorEnvelopeSchema.parse(spacesRes.json()).code).toBe('SERVICE_UNAVAILABLE');
  });
});
