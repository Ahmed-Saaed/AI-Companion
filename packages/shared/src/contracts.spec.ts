import { describe, expect, it } from 'vitest';
import {
  apiErrorEnvelopeSchema,
  cancelGenerationResponseSchema,
  CHAT_FAILURE_CODES,
  chatMessageDtoSchema,
  conversationListResponseSchema,
  conversationSummaryDtoSchema,
  createConversationRequestSchema,
  createEntityId,
  createQuickNoteRequestSchema,
  createSavedItemRequestSchema,
  createSavedItemResponseSchema,
  createSpaceRequestSchema,
  createUploadUrlRequestSchema,
  deleteConversationResponseSchema,
  deleteSavedItemResponseSchema,
  detectDocumentLanguage,
  documentChunkPreviewDtoSchema,
  documentDetailDtoSchema,
  documentDtoSchema,
  documentStatusBadgeSchema,
  duplicateDocumentDetailsSchema,
  generationEventsQuerySchema,
  generationStreamEventSchema,
  getDeterministicDocumentMimeType,
  getDeterministicNoteMimeType,
  GROUNDING_STATUSES,
  INVALID_FILE_TERMINAL_INGESTION_FAILURE_CODES,
  isInvalidFileTerminalIngestionFailureCode,
  isRetryableChatFailureCode,
  isRetryableIngestionFailureCode,
  isValidEmbeddingModelPair,
  listDocumentChunksQuerySchema,
  listDocumentChunksResponseSchema,
  listSavedItemsQuerySchema,
  listSavedItemsResponseSchema,
  listSpacesQuerySchema,
  listSpacesResponseSchema,
  meResponseSchema,
  messageCitationDtoSchema,
  messageListResponseSchema,
  NON_FILE_TERMINAL_INGESTION_FAILURE_CODES,
  normalizeArabicSearchText,
  normalizeDocumentFilename,
  normalizeNoteFilename,
  searchHighlightRangeSchema,
  searchHitDtoSchema,
  searchSpaceRequestSchema,
  searchSpaceResponseSchema,
  RAG_CONFIG,
  readinessResponseSchema,
  registerPushTokenRequestSchema,
  registerPushTokenResponseSchema,
  RETRYABLE_CHAT_FAILURE_CODES,
  RETRYABLE_INGESTION_FAILURE_CODES,
  savedItemDtoSchema,
  savedItemIdParamSchema,
  spaceDtoSchema,
  spaceIdParamSchema,
  spaceSummaryContractSchema,
  streamMessageRequestSchema,
  SYSTEM_LIMITS,
  TERMINAL_CHAT_FAILURE_CODES,
  TERMINAL_INGESTION_FAILURE_CODES,
  trimToCodePoints,
  unregisterPushTokenRequestSchema,
  unregisterPushTokenResponseSchema,
  updateConversationRequestSchema,
  updateMeRequestSchema,
  updateSavedItemRequestSchema,
  updateSpaceRequestSchema,
  uploadInvalidDetailsSchema,
  VALID_EMBEDDING_MODEL_PAIRS,
} from './index.js';

describe('@ai-companion/shared Zod 4 API and SSE contracts', () => {
  it('accepts every valid 1-based SSE generation stream event variant including Arabic excerpts and session abort reasons', () => {
    // covers: Spec 0001 + Spec 0006 AC-1 SSE event envelope and 1-based reconnect sequence contract
    const events = [
      {
        eventId: 'evt_1',
        generationId: 'gen_42',
        sequence: 1,
        type: 'accepted',
        data: {
          conversationId: 'conv_1',
          userMessageId: 'msg_u1',
          assistantMessageId: 'msg_a1',
          conversationTitle: 'مقدمة ابن خلدون',
          quotaMode: 'byok',
          provider: 'google-gemini',
        },
      },
      {
        eventId: 'evt_2',
        generationId: 'gen_42',
        sequence: 2,
        type: 'token',
        data: { delta: '' },
      },
      {
        eventId: 'evt_3',
        generationId: 'gen_42',
        sequence: 3,
        type: 'citation',
        data: {
          citationId: 'cit_1',
          rank: 1,
          documentId: 'doc_1',
          chunkId: 'chk_9',
          documentTitle: 'مقدمة ابن خلدون',
          pageNumber: 14,
          pageEnd: 15,
          sectionPath: 'الفصل الأول',
          excerpt: 'العمران البشري لا بد له من سياسة ينتظم بها أمره.',
          relevanceScore: 0.032,
        },
      },
      {
        eventId: 'evt_4',
        generationId: 'gen_42',
        sequence: 4,
        type: 'usage',
        data: { inputTokens: 1240, outputTokens: 185 },
      },
      {
        eventId: 'evt_5',
        generationId: 'gen_42',
        sequence: 5,
        type: 'completed',
        data: { assistantMessageId: 'msg_99', groundingStatus: 'grounded' },
      },
      {
        eventId: 'evt_6',
        generationId: 'gen_43',
        sequence: 2,
        type: 'failed',
        data: {
          assistantMessageId: 'msg_100',
          errorCode: 'QUOTA_EXHAUSTED',
          retryable: false,
          message: 'Starter quota reached',
        },
      },
      {
        eventId: 'evt_7',
        generationId: 'gen_44',
        sequence: 2,
        type: 'cancelled',
        data: { assistantMessageId: 'msg_101', reason: 'session_revoked' },
      },
    ];

    for (const candidate of events) {
      expect(() => generationStreamEventSchema.parse(candidate)).not.toThrow();
    }
  });

  it('rejects sequence 0 or negative sequence numbers, invalid page numbers, and unknown stream event types', () => {
    expect(() =>
      generationStreamEventSchema.parse({
        eventId: 'evt_zero_seq',
        generationId: 'gen_1',
        sequence: 0,
        type: 'token',
        data: { delta: 'hi' },
      }),
    ).toThrow();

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
          rank: 1,
          documentId: 'doc_1',
          chunkId: 'chk_1',
          documentTitle: 'Book',
          pageNumber: 0,
          sectionPath: null,
          excerpt: 'Excerpt',
          relevanceScore: null,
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

  it('validates Feature 5 profile, SpaceDto, embedding pairs, limits, and error codes (Spec 0004 AC-1)', () => {
    expect(SYSTEM_LIMITS.maxActiveSpacesPerUser).toBe(20);
    expect(SYSTEM_LIMITS.maxSpaceNameLength).toBe(80);
    expect(SYSTEM_LIMITS.maxSpaceDescriptionLength).toBe(300);
    expect(SYSTEM_LIMITS.maxUserNameLength).toBe(80);
    expect(SYSTEM_LIMITS.minPasswordLength).toBe(8);
    expect(SYSTEM_LIMITS.maxPasswordLength).toBe(128);

    expect(VALID_EMBEDDING_MODEL_PAIRS).toHaveLength(2);
    expect(isValidEmbeddingModelPair('openai', 'text-embedding-3-small')).toBe(true);
    expect(isValidEmbeddingModelPair('google-gemini', 'gemini-embedding-001')).toBe(true);
    expect(isValidEmbeddingModelPair('openai', 'gemini-embedding-001')).toBe(false);

    const me = meResponseSchema.parse({
      user: {
        id: 'usr_123',
        name: 'Amina',
        email: 'amina@example.com',
        emailVerified: false,
      },
      profile: {
        preferredLanguage: 'ar',
        activeQuotaMode: 'byok',
      },
      quota: {
        storageBytesUsed: 0,
        storageBytesLimit: SYSTEM_LIMITS.freeByokStorageCapBytes,
        managedMicroUsdRemaining: 0,
      },
      bookNotificationsEnabled: true,
    });
    expect(me.profile.preferredLanguage).toBe('ar');

    expect(() => updateMeRequestSchema.parse({})).toThrow();
    expect(updateMeRequestSchema.parse({ name: '  أحمد  ' }).name).toBe('أحمد');
    expect(updateMeRequestSchema.parse({ preferredLanguage: 'en' }).preferredLanguage).toBe('en');

    const createdDefault = createSpaceRequestSchema.parse({
      name: '  مكتبة الفلسفة  ',
      description: '   ',
    });
    expect(createdDefault.name).toBe('مكتبة الفلسفة');
    expect(createdDefault.description).toBeNull();

    const createdExplicit = createSpaceRequestSchema.parse({
      name: 'Science Notes',
      description: 'Physics & biology',
      embeddingProvider: 'google-gemini',
      embeddingModel: 'gemini-embedding-001',
    });
    expect(createdExplicit.embeddingModel).toBe('gemini-embedding-001');

    // Partial or mismatched embedding pairs must fail
    expect(() =>
      createSpaceRequestSchema.parse({
        name: 'Partial',
        embeddingProvider: 'openai',
      }),
    ).toThrow();
    expect(() =>
      createSpaceRequestSchema.parse({
        name: 'Mismatched',
        embeddingProvider: 'openai',
        embeddingModel: 'gemini-embedding-001',
      }),
    ).toThrow();

    // PATCH space requires at least one field and normalizes whitespace description to null
    expect(() => updateSpaceRequestSchema.parse({})).toThrow();
    expect(updateSpaceRequestSchema.parse({ description: '   ' }).description).toBeNull();
    expect(updateSpaceRequestSchema.parse({ name: 'Renamed' }).name).toBe('Renamed');

    const query = listSpacesQuerySchema.parse({ limit: '10' });
    expect(query).toEqual({ status: 'active', limit: 10 });

    const spaceDto = spaceDtoSchema.parse({
      id: createEntityId(),
      name: 'History',
      description: null,
      embeddingProvider: 'openai',
      embeddingModel: 'text-embedding-3-small',
      reindexStatus: 'idle',
      archivedAt: null,
      createdAt: '2026-12-29T10:00:00.000Z',
      updatedAt: '2026-12-29T10:00:00.000Z',
    });
    expect(
      listSpacesResponseSchema.parse({
        items: [spaceDto],
        nextCursor: null,
        activeCount: 1,
        maxActiveSpaces: 20,
      }).activeCount,
    ).toBe(1);

    expect(() => spaceIdParamSchema.parse({ spaceId: 'not-a-uuid' })).toThrow();
    for (const code of [
      'SPACE_NOT_FOUND',
      'SPACE_LIMIT_REACHED',
      'ACCOUNT_DELETING',
      'SERVICE_UNAVAILABLE',
    ] as const) {
      expect(
        apiErrorEnvelopeSchema.parse({
          code,
          message: 'Error',
          requestId: 'req_1',
        }).code,
      ).toBe(code);
    }
  });

  it('validates Feature 6 upload, quick note, document, and failure code contracts (Spec 0005 AC-1)', () => {
    // covers: Spec 0005 AC-1
    const sha256 = 'a'.repeat(64);
    expect(
      createUploadUrlRequestSchema.parse({
        originalFilename: '  Chapter 1.MD  ',
        format: 'md',
        byteSize: 1024,
        contentHash: sha256,
      }).originalFilename,
    ).toBe('Chapter 1.MD');

    expect(() =>
      createUploadUrlRequestSchema.parse({
        originalFilename: 'notes.md',
        format: 'txt',
        byteSize: 1024,
        contentHash: sha256,
      }),
    ).toThrow();

    expect(() =>
      createUploadUrlRequestSchema.parse({
        originalFilename: 'notes.txt',
        format: 'txt',
        byteSize: SYSTEM_LIMITS.maxTextNoteBytes + 1,
        contentHash: sha256,
      }),
    ).toThrow();

    expect(() =>
      createUploadUrlRequestSchema.parse({
        originalFilename: 'notes.txt',
        format: 'txt',
        byteSize: 10,
        contentHash: 'A'.repeat(64),
      }),
    ).toThrow();

    expect(
      createQuickNoteRequestSchema.parse({
        title: '  ملاحظة سريعة  ',
        content: 'محتوى عربي صالح',
      }).title,
    ).toBe('ملاحظة سريعة');

    expect(() =>
      createQuickNoteRequestSchema.parse({ title: 'Blank', content: '   \n\t  ' }),
    ).toThrow();

    expect(() =>
      createQuickNoteRequestSchema.parse({
        title: 'Too big',
        content: 'أ'.repeat(SYSTEM_LIMITS.maxQuickNoteBytes),
      }),
    ).toThrow();

    const doc = documentDtoSchema.parse({
      id: createEntityId(),
      knowledgeSpaceId: createEntityId(),
      originalFilename: 'note.md',
      title: null,
      author: null,
      format: 'md',
      mimeType: getDeterministicNoteMimeType('md'),
      byteSize: 42,
      contentHash: sha256,
      status: 'indexed',
      pageCount: null,
      chapterCount: null,
      latestJobProgressPercent: 100,
      language: 'ar',
      failureCode: null,
      indexedAt: '2026-12-30T00:00:00.000Z',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    });
    expect(
      documentDetailDtoSchema.parse({
        ...doc,
        chunkCount: 3,
        retryable: false,
        latestJob: null,
      }).chunkCount,
    ).toBe(3);

    expect(listDocumentChunksQuerySchema.parse({ afterOrdinal: '0', limit: '10' })).toEqual({
      afterOrdinal: 0,
      limit: 10,
    });

    for (const code of RETRYABLE_INGESTION_FAILURE_CODES) {
      expect(isRetryableIngestionFailureCode(code)).toBe(true);
    }
    for (const code of TERMINAL_INGESTION_FAILURE_CODES) {
      expect(isRetryableIngestionFailureCode(code)).toBe(false);
    }
    expect(isRetryableIngestionFailureCode(null)).toBe(false);

    expect(
      duplicateDocumentDetailsSchema.parse({
        existingDocument: {
          id: doc.id,
          originalFilename: doc.originalFilename,
          status: 'indexed',
          createdAt: doc.createdAt,
        },
      }).existingDocument.id,
    ).toBe(doc.id);

    expect(
      uploadInvalidDetailsSchema.parse({ failureCode: 'INVALID_UTF8_ENCODING' }).failureCode,
    ).toBe('INVALID_UTF8_ENCODING');

    for (const code of [
      'SPACE_ARCHIVED',
      'DUPLICATE_DOCUMENT',
      'CONCURRENCY_LIMIT_REACHED',
      'INVALID_STATE_TRANSITION',
      'UPLOAD_NOT_FOUND',
    ] as const) {
      expect(apiErrorEnvelopeSchema.parse({ code, message: 'Err', requestId: 'req_6' }).code).toBe(
        code,
      );
    }

    expect(detectDocumentLanguage('12345 !@#')).toBe('en');
    expect(detectDocumentLanguage('هذا نص عربي كامل للقراءة')).toBe('ar');
    expect(detectDocumentLanguage('English text with مرحبا بك')).toBe('mixed');
    expect(normalizeArabicSearchText('الْمَدْرَسَةُ إِبْرَاهِيمُ عَلَى')).toBe('المدرسه ابراهيم علي');
    expect(normalizeNoteFilename('كتاب جديد.md', 'md')).toBe('note.md');
    expect(normalizeNoteFilename('Reading Notes (1).TXT', 'txt')).toBe('reading-notes-1.txt');
    expect(getDeterministicNoteMimeType('txt')).toBe('text/plain; charset=utf-8');
    expect(getDeterministicNoteMimeType('md')).toBe('text/markdown; charset=utf-8');
  });

  it('validates Feature 7 chat DTOs, failure codes, RAG_CONFIG, and stream requests (Spec 0006 AC-1)', () => {
    // covers: Spec 0006 AC-1
    expect(RAG_CONFIG.maxQuestionChars).toBe(2000);
    expect(RAG_CONFIG.maxConversationTitleChars).toBe(80);
    expect(RAG_CONFIG.maxHistoryTurns).toBe(6);
    expect(RAG_CONFIG.maxHistoryTokens).toBe(1500);
    expect(RAG_CONFIG.rrfK).toBe(60);
    expect(RAG_CONFIG.maxContextChunks).toBe(8);
    expect(RAG_CONFIG.maxContextTokens).toBe(4000);
    expect(RAG_CONFIG.minCosineSimilarityFloor).toBe(0.25);
    expect(RAG_CONFIG.streamReplayTtlSeconds).toBe(900);
    expect(RAG_CONFIG.activePromptVersion).toBe('rag-chat-v1');

    expect(GROUNDING_STATUSES).toEqual(['grounded', 'insufficient_evidence']);
    expect(CHAT_FAILURE_CODES.length).toBe(
      RETRYABLE_CHAT_FAILURE_CODES.length + TERMINAL_CHAT_FAILURE_CODES.length,
    );
    for (const code of RETRYABLE_CHAT_FAILURE_CODES) {
      expect(isRetryableChatFailureCode(code)).toBe(true);
    }
    for (const code of TERMINAL_CHAT_FAILURE_CODES) {
      expect(isRetryableChatFailureCode(code)).toBe(false);
    }

    for (const code of [
      'CONVERSATION_NOT_FOUND',
      'GENERATION_NOT_FOUND',
      'INVALID_API_KEY',
      'CONTENT_FILTERED',
      'QUOTA_EXHAUSTED',
    ] as const) {
      expect(apiErrorEnvelopeSchema.parse({ code, message: 'Err', requestId: 'req_7' }).code).toBe(
        code,
      );
    }

    expect(createConversationRequestSchema.parse({ title: '  Reading thread  ' }).title).toBe(
      'Reading thread',
    );
    expect(createConversationRequestSchema.parse({}).title).toBeUndefined();

    const req = streamMessageRequestSchema.parse({
      content: '  What did Ibn Khaldun write about asabiyyah?  ',
      clientRequestId: createEntityId(),
      documentIds: [createEntityId()],
    });
    expect(req.content).toBe('What did Ibn Khaldun write about asabiyyah?');

    expect(() =>
      streamMessageRequestSchema.parse({
        content: 'Question',
        clientRequestId: createEntityId(),
        documentIds: [],
      }),
    ).toThrow();

    const conv = conversationSummaryDtoSchema.parse({
      id: createEntityId(),
      knowledgeSpaceId: createEntityId(),
      title: 'New chat',
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    });
    expect(
      conversationListResponseSchema.parse({
        items: [conv],
        nextCursor: null,
        indexedDocumentCount: 2,
      }).indexedDocumentCount,
    ).toBe(2);

    const citation = messageCitationDtoSchema.parse({
      id: createEntityId(),
      rank: 1,
      documentId: createEntityId(),
      chunkId: createEntityId(),
      documentTitle: 'muqaddimah.md',
      pageNumber: null,
      pageEnd: null,
      sectionPath: 'Chapter 1',
      excerpt: 'Asabiyyah binds groups together.',
      relevanceScore: 0.0327,
    });
    const message = chatMessageDtoSchema.parse({
      id: createEntityId(),
      conversationId: conv.id,
      role: 'assistant',
      content: 'Asabiyyah binds groups together [1].',
      status: 'completed',
      generationId: createEntityId(),
      groundingStatus: 'grounded',
      failureCode: null,
      retryable: false,
      citations: [citation],
      createdAt: '2026-12-30T00:00:00.000Z',
      completedAt: '2026-12-30T00:00:01.000Z',
    });
    expect(
      messageListResponseSchema.parse({ items: [message], nextCursor: null }).items,
    ).toHaveLength(1);
    expect(generationEventsQuerySchema.parse({})).toEqual({ afterSequence: 0 });
    expect(
      cancelGenerationResponseSchema.parse({
        generationId: createEntityId(),
        status: 'cancelling',
      }).status,
    ).toBe('cancelling');
  });

  it('validates Feature 8 book upload, parser failure codes, provenance DTOs, and push token contracts (Spec 0007 AC-1)', () => {
    // covers: Spec 0007 AC-1
    const sha256 = 'b'.repeat(64);
    expect(
      createUploadUrlRequestSchema.parse({
        originalFilename: 'مقدمة ابن خلدون.pdf',
        format: 'pdf',
        byteSize: SYSTEM_LIMITS.maxFileBytes,
        contentHash: sha256,
      }).format,
    ).toBe('pdf');

    expect(
      createUploadUrlRequestSchema.parse({
        originalFilename: 'Deep Work.EPUB',
        format: 'epub',
        byteSize: 12_000_000,
        contentHash: sha256,
      }).format,
    ).toBe('epub');

    expect(() =>
      createUploadUrlRequestSchema.parse({
        originalFilename: 'too-big.pdf',
        format: 'pdf',
        byteSize: SYSTEM_LIMITS.maxFileBytes + 1,
        contentHash: sha256,
      }),
    ).toThrow();

    expect(getDeterministicDocumentMimeType('pdf')).toBe('application/pdf');
    expect(getDeterministicDocumentMimeType('epub')).toBe('application/epub+zip');
    expect(normalizeDocumentFilename('مقدمة ابن خلدون.pdf', 'pdf')).toBe('book.pdf');
    expect(normalizeDocumentFilename('كتاب.epub', 'epub')).toBe('book.epub');
    expect(trimToCodePoints('📚 Book Title', 4)).toBe('📚 Bo');

    expect(isRetryableIngestionFailureCode('PARSER_TIMEOUT')).toBe(true);
    for (const code of INVALID_FILE_TERMINAL_INGESTION_FAILURE_CODES) {
      expect(isInvalidFileTerminalIngestionFailureCode(code)).toBe(true);
      expect(isRetryableIngestionFailureCode(code)).toBe(false);
    }
    for (const code of NON_FILE_TERMINAL_INGESTION_FAILURE_CODES) {
      expect(isInvalidFileTerminalIngestionFailureCode(code)).toBe(false);
    }

    const chunk = documentChunkPreviewDtoSchema.parse({
      id: createEntityId(),
      ordinal: 0,
      content: 'Chapter 1 excerpt',
      tokenCount: 120,
      pageNumber: 42,
      pageEnd: 43,
      chapterIndex: 1,
      chapterTitle: 'Chapter 1',
      sectionPath: 'Chapter 1 > Intro',
      charStart: 0,
      charEnd: 17,
      lineStart: null,
      lineEnd: null,
      headingLevel: null,
    });
    expect(chunk.pageEnd).toBe(43);

    const reg = registerPushTokenRequestSchema.parse({
      expoPushToken: 'ExponentPushToken[abc123_XYZ-987654]',
      platform: 'android',
      bookNotificationsEnabled: true,
    });
    expect(reg.platform).toBe('android');
    expect(
      registerPushTokenResponseSchema.parse({ registered: true, bookNotificationsEnabled: true })
        .registered,
    ).toBe(true);
    expect(
      unregisterPushTokenRequestSchema.parse({
        expoPushToken: 'ExpoPushToken[abc123_XYZ-987654]',
      }).expoPushToken,
    ).toContain('ExpoPushToken[');
    expect(unregisterPushTokenResponseSchema.parse({ unregistered: true }).unregistered).toBe(true);

    expect(() =>
      registerPushTokenRequestSchema.parse({
        expoPushToken: 'invalid-token',
        platform: 'android',
      }),
    ).toThrow();
  });

  it('validates Feature 9 conversation management and saved bookmark contracts (Spec 0008 AC-1)', () => {
    const rename = updateConversationRequestSchema.parse({ title: '  Notes on Ibn Khaldun  ' });
    expect(rename.title).toBe('Notes on Ibn Khaldun');
    expect(() => updateConversationRequestSchema.parse({ title: '   ' })).toThrow();

    expect(
      deleteConversationResponseSchema.parse({
        conversationId: '550e8400-e29b-41d4-a716-446655440001',
        deleted: true,
      }).deleted,
    ).toBe(true);

    const createFromMsg = createSavedItemRequestSchema.parse({
      sourceMessageId: '550e8400-e29b-41d4-a716-446655440002',
      title: '  Key insight  ',
      userNote: '   ',
    });
    expect(createFromMsg.title).toBe('Key insight');
    expect(createFromMsg.userNote).toBeNull();

    // Must specify exactly one of sourceMessageId or sourceChunkId
    expect(() => createSavedItemRequestSchema.parse({ title: 'Orphan' })).toThrow();
    expect(() =>
      createSavedItemRequestSchema.parse({
        sourceMessageId: '550e8400-e29b-41d4-a716-446655440002',
        sourceChunkId: '550e8400-e29b-41d4-a716-446655440003',
      }),
    ).toThrow();

    expect(() => updateSavedItemRequestSchema.parse({})).toThrow();
    const updateNote = updateSavedItemRequestSchema.parse({ userNote: 'Review before exam' });
    expect(updateNote.userNote).toBe('Review before exam');

    const query = listSavedItemsQuerySchema.parse({
      spaceId: '550e8400-e29b-41d4-a716-446655440004',
    });
    expect(query.limit).toBe(20);

    const saved = savedItemDtoSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440005',
      knowledgeSpaceId: '550e8400-e29b-41d4-a716-446655440004',
      spaceName: 'History',
      sourceType: 'message',
      sourceAvailable: true,
      sourceMessageId: '550e8400-e29b-41d4-a716-446655440002',
      sourceConversationId: '550e8400-e29b-41d4-a716-446655440001',
      sourceDocumentId: null,
      sourceChunkId: null,
      sourceDocumentTitle: null,
      sourceSectionPath: null,
      sourcePageNumber: null,
      sourcePageEnd: null,
      title: 'Key insight',
      excerptMarkdown: 'Asabiyyah drives dynastic cycles [1].',
      userNote: 'Review before exam',
      citations: [],
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    });
    expect(
      createSavedItemResponseSchema.parse({ savedItem: saved, alreadySaved: false }).alreadySaved,
    ).toBe(false);
    expect(
      listSavedItemsResponseSchema.parse({ items: [saved], nextCursor: null }).items,
    ).toHaveLength(1);
    expect(savedItemIdParamSchema.parse({ savedItemId: saved.id }).savedItemId).toBe(saved.id);
    expect(
      deleteSavedItemResponseSchema.parse({ savedItemId: saved.id, deleted: true }).deleted,
    ).toBe(true);
    expect(
      apiErrorEnvelopeSchema.parse({
        code: 'SAVED_ITEM_NOT_FOUND',
        message: 'Saved item not found',
        requestId: 'req_saved',
      }).code,
    ).toBe('SAVED_ITEM_NOT_FOUND');
  });

  it('validates bilingual search contracts and mutually exclusive chunk window cursors (Spec 0009 AC-1, AC-6)', () => {
    const parsedReq = searchSpaceRequestSchema.parse({
      query: '  معرفة العصبية  ',
      filters: {
        formats: ['book'],
        documentIds: ['550e8400-e29b-41d4-a716-446655440000'],
      },
    });
    expect(parsedReq.query).toBe('معرفة العصبية');
    expect(parsedReq.mode).toBe('hybrid');
    expect(parsedReq.limit).toBe(20);

    // Reject < 2 chars, empty filter arrays, and > 25 documentIds
    expect(() => searchSpaceRequestSchema.parse({ query: 'a' })).toThrow();
    expect(() =>
      searchSpaceRequestSchema.parse({ query: 'valid query', filters: { formats: [] } }),
    ).toThrow();
    expect(() =>
      searchSpaceRequestSchema.parse({ query: 'valid query', filters: { documentIds: [] } }),
    ).toThrow();
    expect(() =>
      searchSpaceRequestSchema.parse({
        query: 'valid query',
        filters: {
          documentIds: Array.from(
            { length: 26 },
            (_, i) => `550e8400-e29b-41d4-a716-4466554400${String(i).padStart(2, '0')}`,
          ),
        },
      }),
    ).toThrow();

    expect(() => searchHighlightRangeSchema.parse({ start: 5, end: 5 })).toThrow();
    expect(searchHighlightRangeSchema.parse({ start: 2, end: 8 })).toEqual({ start: 2, end: 8 });

    const hit = searchHitDtoSchema.parse({
      chunkId: '550e8400-e29b-41d4-a716-446655440010',
      documentId: '550e8400-e29b-41d4-a716-446655440011',
      documentTitle: 'Muqaddimah',
      documentFormat: 'pdf',
      ordinal: 12,
      sectionPath: 'Chapter 2',
      pageNumber: 42,
      pageEnd: 43,
      chapterTitle: 'Bedouin Civilization',
      matchType: 'both',
      excerpt: '...Asabiyyah drives dynastic cycles...',
      highlights: [{ start: 3, end: 12 }],
      content: 'Asabiyyah drives dynastic cycles across generations.',
    });
    expect(
      searchSpaceResponseSchema.parse({
        queryModeUsed: 'hybrid',
        degradedToExact: false,
        indexedDocumentCount: 4,
        processingDocumentCount: 1,
        totalReturned: 1,
        results: [hit],
      }).totalReturned,
    ).toBe(1);

    // Chunk window cursors: single cursor passes, multiple cursors fail
    expect(listDocumentChunksQuerySchema.parse({ aroundOrdinal: '42', limit: '10' })).toEqual({
      limit: 10,
      aroundOrdinal: 42,
    });
    expect(listDocumentChunksQuerySchema.parse({ beforeOrdinal: '10' })).toEqual({
      limit: 20,
      beforeOrdinal: 10,
    });
    expect(() =>
      listDocumentChunksQuerySchema.parse({ aroundOrdinal: 10, afterOrdinal: 5 }),
    ).toThrow();
    expect(() =>
      listDocumentChunksQuerySchema.parse({ beforeOrdinal: 10, afterOrdinal: 5 }),
    ).toThrow();

    expect(
      listDocumentChunksResponseSchema.parse({
        items: [],
        nextAfterOrdinal: null,
        prevBeforeOrdinal: null,
        hasPrevious: true,
        totalChunks: 40,
      }).hasPrevious,
    ).toBe(true);
  });
});
