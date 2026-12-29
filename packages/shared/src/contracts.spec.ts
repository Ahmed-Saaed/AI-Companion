import { describe, expect, it } from 'vitest';
import {
  apiErrorEnvelopeSchema,
  createEntityId,
  documentStatusBadgeSchema,
  generationStreamEventSchema,
  readinessResponseSchema,
  spaceSummaryContractSchema,
} from './index.js';

describe('@ai-companion/shared Zod 4 API and SSE contracts', () => {
  it('accepts every valid SSE generation stream event variant including Arabic excerpts and session abort reasons', () => {
    // covers: Spec 0001 SSE event envelope and reconnect sequence contract
    const events = [
      {
        eventId: 'evt_0',
        generationId: 'gen_42',
        sequence: 0,
        type: 'accepted',
        data: {
          conversationId: 'conv_1',
          quotaMode: 'byok',
          provider: 'google-gemini',
        },
      },
      {
        eventId: 'evt_1',
        generationId: 'gen_42',
        sequence: 1,
        type: 'token',
        data: { delta: '' },
      },
      {
        eventId: 'evt_2',
        generationId: 'gen_42',
        sequence: 2,
        type: 'citation',
        data: {
          citationId: 'cit_1',
          documentId: 'doc_1',
          chunkId: 'chk_9',
          documentTitle: 'مقدمة ابن خلدون',
          pageNumber: 14,
          sectionPath: 'الفصل الأول',
          excerpt: 'العمران البشري لا بد له من سياسة ينتظم بها أمره.',
        },
      },
      {
        eventId: 'evt_3',
        generationId: 'gen_42',
        sequence: 3,
        type: 'usage',
        data: { inputTokens: 1240, outputTokens: 185 },
      },
      {
        eventId: 'evt_4',
        generationId: 'gen_42',
        sequence: 4,
        type: 'completed',
        data: { assistantMessageId: 'msg_99' },
      },
      {
        eventId: 'evt_5',
        generationId: 'gen_43',
        sequence: 1,
        type: 'failed',
        data: {
          errorCode: 'QUOTA_EXCEEDED',
          message: 'Starter quota reached',
        },
      },
      {
        eventId: 'evt_6',
        generationId: 'gen_44',
        sequence: 2,
        type: 'cancelled',
        data: { reason: 'session_revoked' },
      },
    ];

    for (const candidate of events) {
      expect(() => generationStreamEventSchema.parse(candidate)).not.toThrow();
    }
  });

  it('rejects negative sequence numbers, invalid page numbers, and unknown stream event types', () => {
    expect(() =>
      generationStreamEventSchema.parse({
        eventId: 'evt_bad_seq',
        generationId: 'gen_1',
        sequence: -1,
        type: 'token',
        data: { delta: 'hi' },
      }),
    ).toThrow();

    expect(() =>
      generationStreamEventSchema.parse({
        eventId: 'evt_bad_page',
        generationId: 'gen_1',
        sequence: 1,
        type: 'citation',
        data: {
          citationId: 'cit_1',
          documentId: 'doc_1',
          chunkId: 'chk_1',
          documentTitle: 'Book',
          pageNumber: 0,
          sectionPath: null,
          excerpt: 'Excerpt',
        },
      }),
    ).toThrow();

    expect(() =>
      generationStreamEventSchema.parse({
        eventId: 'evt_unknown',
        generationId: 'gen_1',
        sequence: 1,
        type: 'tool_execution',
        data: {},
      }),
    ).toThrow();
  });

  it('validates space summary trimming, embedding model locks, error envelopes, and readiness checks', () => {
    const space = spaceSummaryContractSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      name: '  قراءات الفلسفة  ',
      embeddingProvider: 'google-gemini',
      embeddingModel: 'gemini-embedding-001',
      documentCount: 3,
    });
    expect(space.name).toBe('قراءات الفلسفة');

    expect(() =>
      spaceSummaryContractSchema.parse({
        id: 'not-a-uuid',
        name: 'Valid Name',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
        documentCount: 0,
      }),
    ).toThrow();

    const err = apiErrorEnvelopeSchema.parse({
      code: 'BYOK_KEY_REQUIRED',
      message: 'Add a Gemini or OpenAI API key to use free mode',
      requestId: 'req_123',
      details: { quotaMode: 'byok' },
    });
    expect(err.code).toBe('BYOK_KEY_REQUIRED');

    const readiness = readinessResponseSchema.parse({
      status: 'degraded',
      adapterMode: 'live',
      checks: { llmProviderPort: 'up', streamBufferPort: 'down' },
      timestamp: '2026-12-29T00:00:00.000Z',
    });
    expect(readiness.status).toBe('degraded');
    expect(documentStatusBadgeSchema.parse('extracting')).toBe('extracting');
  });

  it('generates valid time-ordered UUIDv7 entity IDs and accepts database error codes', () => {
    // covers: Spec 0002 AC-8 UUIDv7 helper and CONFLICT / DATABASE_UNAVAILABLE error codes
    const first = createEntityId();
    const second = createEntityId();

    const uuidv7Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(first).toMatch(uuidv7Pattern);
    expect(second).toMatch(uuidv7Pattern);
    expect(first).not.toBe(second);
    expect(first < second).toBe(true);

    expect(
      apiErrorEnvelopeSchema.parse({
        code: 'CONFLICT',
        message: 'Duplicate resource',
        requestId: 'req_conflict',
      }).code,
    ).toBe('CONFLICT');

    expect(
      apiErrorEnvelopeSchema.parse({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database readiness check failed',
        requestId: 'req_db_down',
      }).code,
    ).toBe('DATABASE_UNAVAILABLE');
  });

  it('produces strictly monotonically ordered RFC 9562 UUIDv7 IDs across rapid bursts (AC-8)', () => {
    const ids = Array.from({ length: 50 }, () => createEntityId());
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(50);

    for (let i = 1; i < ids.length; i += 1) {
      expect(ids[i - 1]! < ids[i]!).toBe(true);
    }
  });
});
