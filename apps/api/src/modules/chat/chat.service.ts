/**
 * WHY ChatService DECOUPLES GENERATION FROM HTTP SOCKETS & COMMITS POSTGRES BEFORE REDIS TERMINAL:
 * 1. All 4xx checks (auth, space archive, active conversation, documentIds, indexed count,
 *    clientRequestId idempotency, max 2 concurrent streams under SELECT ... FOR UPDATE on
 *    quota_balances, and credential resolution) execute BEFORE Fastify reply.hijack() so
 *    standard JSON error envelopes return cleanly on validation/conflict failures.
 * 2. Once accepted (sequence = 1) is seeded in Redis Stream, generation runs decoupled from
 *    the HTTP socket so mobile cell handoffs or backgrounding never abort the LLM. Reconnects
 *    replay missed events from Redis Stream.
 * 3. Every terminal DB commit (messages guarded by WHERE status IN ('pending', 'streaming'),
 *    message_citations, usage_ledger) completes strictly BEFORE appending the terminal SSE
 *    event to Redis Stream so clients invalidating RTK Query on `completed`/`failed`/`cancelled`
 *    always read the committed PostgreSQL state.
 */
import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  cancelGenerationResponseSchema,
  chatMessageDtoSchema,
  conversationListResponseSchema,
  conversationSummaryDtoSchema,
  createEntityId,
  deleteConversationResponseSchema,
  detectDocumentLanguage,
  isRetryableChatFailureCode,
  messageCitationDtoSchema,
  messageListResponseSchema,
  normalizeArabicSearchText,
  RAG_CONFIG,
  type AccountQuotaMode,
  type AiProviderId,
  type CancelGenerationResponse,
  type ChatFailureCode,
  type ChatMessageDto,
  type ConversationListResponse,
  type ConversationSummaryDto,
  type CreateConversationRequest,
  type DeleteConversationResponse,
  type EmbeddingModelId,
  type GenerationStreamEvent,
  type GroundingStatus,
  type ListConversationsQuery,
  type ListMessagesQuery,
  type MessageCitationDto,
  type MessageListResponse,
  type StreamMessageRequest,
  type SupportedUiLanguage,
  type UpdateConversationRequest,
} from '@ai-companion/shared';
import { and, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import type { AppDatabase, AppTransaction } from '../../infrastructure/database/database.tokens.js';
import {
  conversations,
  documentChunks,
  documents,
  knowledgeSpaces,
  messageCitations,
  messages,
  usageLedger,
  userApiKeys,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';
import {
  CREDENTIAL_VAULT_PORT,
  EMBEDDING_PROVIDER_PORT,
  LLM_PROVIDER_PORT,
  NormalizedProviderException,
  STREAM_BUFFER_PORT,
  VECTOR_RETRIEVAL_PORT,
  type CredentialVaultPort,
  type EmbeddingProviderPort,
  type LlmProviderPort,
  type ResolvedAiCredential,
  type RetrievedChunkMatch,
  type StreamAbortReason,
  type StreamBufferPort,
  type VectorRetrievalPort,
} from '../../infrastructure/ports/index.js';
import { estimateUsageMicroUsd } from './chat.pricing.js';
import { CitationMarkerFilter, getInsufficientEvidenceMessage } from './citation-marker-filter.js';
import { RagPromptAssembler } from './rag-prompt-assembler.js';

const chatCursorPayloadSchema = z.object({
  ts: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
  id: z.string().uuid(),
});

type ChatCursorPayload = z.infer<typeof chatCursorPayloadSchema>;

function encodeChatCursor(payload: ChatCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeChatCursor(rawCursor: string): ChatCursorPayload {
  try {
    const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
    return chatCursorPayloadSchema.parse(JSON.parse(decoded));
  } catch {
    throw new UnprocessableEntityException({
      code: 'VALIDATION_ERROR',
      message: 'Invalid pagination cursor',
    });
  }
}

function formatAutoConversationTitle(content: string): string {
  const collapsed = content.replace(/\s+/g, ' ').trim();
  const sliced = Array.from(collapsed).slice(0, RAG_CONFIG.maxConversationTitleChars).join('');
  return sliced.length > 0 ? sliced : 'New chat';
}

function chatModelForProvider(provider: AiProviderId): string {
  return provider === 'google-gemini' ? 'gemini-2.5-flash' : 'gpt-4.1-mini';
}

function mapProviderErrorToChatFailure(err: unknown): {
  readonly code: ChatFailureCode;
  readonly retryable: boolean;
  readonly message: string;
} {
  if (err instanceof NormalizedProviderException) {
    switch (err.code) {
      case 'INVALID_API_KEY':
        return {
          code: 'INVALID_API_KEY',
          retryable: false,
          message: 'API key was rejected by provider',
        };
      case 'RATE_LIMITED':
        return { code: 'RATE_LIMITED', retryable: true, message: 'Provider rate limit exceeded' };
      case 'QUOTA_EXHAUSTED':
        return { code: 'QUOTA_EXHAUSTED', retryable: false, message: 'Provider quota exhausted' };
      case 'PROVIDER_TIMEOUT':
        return { code: 'GENERATION_TIMEOUT', retryable: true, message: 'Generation timed out' };
      case 'CONTENT_FILTERED':
        return {
          code: 'CONTENT_FILTERED',
          retryable: false,
          message: 'Response blocked by safety filter',
        };
      case 'PROVIDER_UNAVAILABLE':
      default:
        return {
          code: 'PROVIDER_UNAVAILABLE',
          retryable: true,
          message: 'AI provider temporarily unavailable',
        };
    }
  }
  return {
    code: 'INTERNAL_ERROR',
    retryable: true,
    message: 'An unexpected error occurred during generation',
  };
}

export interface PreparedNewGeneration {
  readonly mode: 'new';
  readonly generationId: string;
  readonly conversationId: string;
  readonly userMessageId: string;
  readonly assistantMessageId: string;
  readonly conversationTitle: string;
  readonly ownerUserId: string;
  readonly spaceId: string;
  readonly embeddingProvider: AiProviderId;
  readonly embeddingModel: EmbeddingModelId;
  readonly embeddingCredential: ResolvedAiCredential;
  readonly chatCredential: ResolvedAiCredential;
  readonly chatModel: string;
  readonly questionContent: string;
  readonly documentIdsFilter?: readonly string[];
  readonly answerLanguage: SupportedUiLanguage;
}

export interface PreparedReattachGeneration {
  readonly mode: 'reattach';
  readonly generationId: string;
  readonly afterSequence: number;
}

export type PreparedStreamResult = PreparedNewGeneration | PreparedReattachGeneration;

interface ActiveGenerationHandle {
  readonly abortController: AbortController;
  readonly promise: Promise<void>;
}

@Injectable()
export class ChatService implements OnApplicationShutdown {
  private readonly logger = new Logger(ChatService.name);
  private readonly activeGenerations = new Map<string, ActiveGenerationHandle>();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly config: ConfigService<ApiEnv, true>,
    private readonly promptAssembler: RagPromptAssembler,
    @Inject(VECTOR_RETRIEVAL_PORT) private readonly retrievalPort: VectorRetrievalPort,
    @Inject(EMBEDDING_PROVIDER_PORT) private readonly embeddingPort: EmbeddingProviderPort,
    @Inject(LLM_PROVIDER_PORT) private readonly llmPort: LlmProviderPort,
    @Inject(CREDENTIAL_VAULT_PORT) private readonly credentialVault: CredentialVaultPort,
    @Inject(STREAM_BUFFER_PORT) private readonly streamBuffer: StreamBufferPort,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    if (this.activeGenerations.size === 0) {
      return;
    }
    const handles = Array.from(this.activeGenerations.values());
    for (const handle of handles) {
      handle.abortController.abort('shutdown');
    }
    await Promise.allSettled(handles.map((h) => h.promise));
  }

  async createConversation(
    ownerUserId: string,
    spaceId: string,
    input: CreateConversationRequest,
  ): Promise<ConversationSummaryDto> {
    const space = await this.requireOwnedSpace(ownerUserId, spaceId);
    if (space.archivedAt !== null) {
      throw new ConflictException({
        code: 'SPACE_ARCHIVED',
        message: 'Cannot create a conversation in an archived space',
      });
    }

    const id = createEntityId();
    const hasExplicitTitle = typeof input.title === 'string' && input.title.trim().length > 0;
    const title = hasExplicitTitle ? input.title!.trim() : 'New chat';

    const [inserted] = await this.dbService
      .getDb()
      .insert(conversations)
      .values({
        id,
        knowledgeSpaceId: spaceId,
        ownerUserId,
        title,
        titleIsAuto: !hasExplicitTitle,
      })
      .returning({
        id: conversations.id,
        knowledgeSpaceId: conversations.knowledgeSpaceId,
        title: conversations.title,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
      });

    return conversationSummaryDtoSchema.parse({
      id: inserted!.id,
      knowledgeSpaceId: inserted!.knowledgeSpaceId,
      title: inserted!.title,
      createdAt: inserted!.createdAt.toISOString(),
      updatedAt: inserted!.updatedAt.toISOString(),
    });
  }

  async updateConversation(
    ownerUserId: string,
    spaceId: string,
    conversationId: string,
    input: UpdateConversationRequest,
  ): Promise<ConversationSummaryDto> {
    const space = await this.requireOwnedSpace(ownerUserId, spaceId);
    if (space.archivedAt !== null) {
      throw new ConflictException({
        code: 'SPACE_ARCHIVED',
        message: 'Cannot rename a conversation in an archived space',
      });
    }

    const [updated] = await this.dbService
      .getDb()
      .update(conversations)
      .set({
        title: input.title,
        // WHY titleIsAuto = false: once the user explicitly renames a thread, future
        // messages must never overwrite their chosen title.
        titleIsAuto: false,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.knowledgeSpaceId, spaceId),
          eq(conversations.ownerUserId, ownerUserId),
          isNull(conversations.archivedAt),
          isNull(conversations.deletingAt),
        ),
      )
      .returning({
        id: conversations.id,
        knowledgeSpaceId: conversations.knowledgeSpaceId,
        title: conversations.title,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
      });

    if (!updated) {
      throw new NotFoundException({
        code: 'CONVERSATION_NOT_FOUND',
        message: 'Conversation not found',
      });
    }

    return conversationSummaryDtoSchema.parse({
      id: updated.id,
      knowledgeSpaceId: updated.knowledgeSpaceId,
      title: updated.title,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    });
  }

  async deleteConversation(
    ownerUserId: string,
    spaceId: string,
    conversationId: string,
  ): Promise<DeleteConversationResponse> {
    await this.requireOwnedSpace(ownerUserId, spaceId);
    await this.requireActiveConversation(ownerUserId, spaceId, conversationId);

    // Cancel any in-flight generation for this conversation before deleting rows so
    // background LLM loops abort promptly instead of writing into a removed thread.
    const inFlightRows = await this.dbService
      .getDb()
      .select({ generationId: messages.generationId })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.ownerUserId, ownerUserId),
          inArray(messages.status, ['pending', 'streaming']),
        ),
      );

    for (const row of inFlightRows) {
      if (row.generationId) {
        this.activeGenerations.get(row.generationId)?.abortController.abort('user_cancelled');
        await this.streamBuffer
          .publishStreamAbort(row.generationId, 'user_requested')
          .catch(() => undefined);
      }
    }

    // WHY HARD DELETE ON conversations:
    // messages and message_citations cascade automatically, while saved_items.source_message_id
    // uses ON DELETE SET NULL so personal bookmarks created from this thread survive with their
    // saved excerptMarkdown and userNote intact.
    const [deleted] = await this.dbService
      .getDb()
      .delete(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.knowledgeSpaceId, spaceId),
          eq(conversations.ownerUserId, ownerUserId),
        ),
      )
      .returning({ id: conversations.id });

    if (!deleted) {
      throw new NotFoundException({
        code: 'CONVERSATION_NOT_FOUND',
        message: 'Conversation not found',
      });
    }

    return deleteConversationResponseSchema.parse({
      conversationId: deleted.id,
      deleted: true,
    });
  }

  async listConversations(
    ownerUserId: string,
    spaceId: string,
    query: ListConversationsQuery,
  ): Promise<ConversationListResponse> {
    await this.requireOwnedSpace(ownerUserId, spaceId);
    const cursor = query.cursor ? decodeChatCursor(query.cursor) : null;

    const whereConditions = [
      eq(conversations.ownerUserId, ownerUserId),
      eq(conversations.knowledgeSpaceId, spaceId),
      isNull(conversations.archivedAt),
      isNull(conversations.deletingAt),
    ];

    if (cursor) {
      whereConditions.push(
        sql`(${conversations.updatedAt}, ${conversations.id}) < (${cursor.ts}::timestamptz, ${cursor.id}::uuid)`,
      );
    }

    const [rows, indexedCountRows] = await Promise.all([
      this.dbService
        .getDb()
        .select({
          id: conversations.id,
          knowledgeSpaceId: conversations.knowledgeSpaceId,
          title: conversations.title,
          createdAt: conversations.createdAt,
          updatedAt: conversations.updatedAt,
          updatedAtUs: sql<string>`to_char(${conversations.updatedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        })
        .from(conversations)
        .where(and(...whereConditions))
        .orderBy(desc(conversations.updatedAt), desc(conversations.id))
        .limit(query.limit + 1),
      this.dbService
        .getDb()
        .select({ total: count() })
        .from(documents)
        .where(
          and(
            eq(documents.ownerUserId, ownerUserId),
            eq(documents.knowledgeSpaceId, spaceId),
            eq(documents.status, 'indexed'),
          ),
        ),
    ]);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const lastRow = pageRows[pageRows.length - 1];

    return conversationListResponseSchema.parse({
      items: pageRows.map((row) => ({
        id: row.id,
        knowledgeSpaceId: row.knowledgeSpaceId,
        title: row.title,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      })),
      nextCursor:
        hasMore && lastRow ? encodeChatCursor({ ts: lastRow.updatedAtUs, id: lastRow.id }) : null,
      indexedDocumentCount: Number(indexedCountRows[0]?.total ?? 0),
    });
  }

  async listMessages(
    ownerUserId: string,
    spaceId: string,
    conversationId: string,
    query: ListMessagesQuery,
  ): Promise<MessageListResponse> {
    await this.requireOwnedSpace(ownerUserId, spaceId);
    await this.requireActiveConversation(ownerUserId, spaceId, conversationId);

    const cursor = query.beforeCursor ? decodeChatCursor(query.beforeCursor) : null;
    const whereConditions = [
      eq(messages.ownerUserId, ownerUserId),
      eq(messages.conversationId, conversationId),
    ];

    if (cursor) {
      whereConditions.push(
        sql`(${messages.createdAt}, ${messages.id}) < (${cursor.ts}::timestamptz, ${cursor.id}::uuid)`,
      );
    }

    const rows = await this.dbService
      .getDb()
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        role: messages.role,
        content: messages.content,
        status: messages.status,
        generationId: messages.generationId,
        groundingStatus: messages.groundingStatus,
        failureCode: messages.failureCode,
        createdAt: messages.createdAt,
        completedAt: messages.completedAt,
        createdAtUs: sql<string>`to_char(${messages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(messages)
      .where(and(...whereConditions))
      .orderBy(desc(messages.createdAt), desc(messages.id))
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageDesc = hasMore ? rows.slice(0, query.limit) : rows;
    const oldestRow = pageDesc[pageDesc.length - 1];
    const pageAsc = [...pageDesc].reverse();

    const assistantIds = pageAsc.filter((r) => r.role === 'assistant').map((r) => r.id);

    const citationsByMessage = new Map<string, MessageCitationDto[]>();
    if (assistantIds.length > 0) {
      const citationRows = await this.dbService
        .getDb()
        .select({
          id: messageCitations.id,
          assistantMessageId: messageCitations.assistantMessageId,
          rank: messageCitations.rank,
          documentId: messageCitations.documentId,
          chunkId: messageCitations.chunkId,
          relevanceScore: messageCitations.relevanceScore,
          documentTitle: sql<string>`COALESCE(${documents.title}, ${documents.originalFilename})`,
          pageNumber: documentChunks.pageNumber,
          pageEnd: sql<
            number | null
          >`CASE WHEN (${documentChunks.metadata}->>'pageEnd') ~ '^[0-9]+$' THEN (${documentChunks.metadata}->>'pageEnd')::integer ELSE NULL END`,
          sectionPath: documentChunks.sectionPath,
          excerpt: documentChunks.content,
        })
        .from(messageCitations)
        .innerJoin(
          documentChunks,
          and(
            eq(documentChunks.id, messageCitations.chunkId),
            eq(documentChunks.ownerUserId, messageCitations.ownerUserId),
          ),
        )
        .innerJoin(
          documents,
          and(
            eq(documents.id, messageCitations.documentId),
            eq(documents.ownerUserId, messageCitations.ownerUserId),
          ),
        )
        .where(
          and(
            eq(messageCitations.ownerUserId, ownerUserId),
            inArray(messageCitations.assistantMessageId, assistantIds),
            ne(documents.status, 'deleting'),
          ),
        )
        .orderBy(messageCitations.rank);

      for (const row of citationRows) {
        const list = citationsByMessage.get(row.assistantMessageId) ?? [];
        list.push(
          messageCitationDtoSchema.parse({
            id: row.id,
            rank: row.rank,
            documentId: row.documentId,
            chunkId: row.chunkId,
            documentTitle: row.documentTitle,
            pageNumber: row.pageNumber,
            pageEnd: row.pageEnd === null ? null : Number(row.pageEnd),
            sectionPath: row.sectionPath,
            excerpt: row.excerpt,
            relevanceScore: row.relevanceScore,
          }),
        );
        citationsByMessage.set(row.assistantMessageId, list);
      }
    }

    const items: ChatMessageDto[] = pageAsc.map((row) =>
      chatMessageDtoSchema.parse({
        id: row.id,
        conversationId: row.conversationId,
        role: row.role,
        content: row.content,
        status: row.status,
        generationId: row.generationId,
        groundingStatus: row.groundingStatus,
        failureCode: row.failureCode,
        retryable: isRetryableChatFailureCode(row.failureCode),
        citations: citationsByMessage.get(row.id) ?? [],
        createdAt: row.createdAt.toISOString(),
        completedAt: row.completedAt ? row.completedAt.toISOString() : null,
      }),
    );

    return messageListResponseSchema.parse({
      items,
      nextCursor:
        hasMore && oldestRow
          ? encodeChatCursor({ ts: oldestRow.createdAtUs, id: oldestRow.id })
          : null,
    });
  }

  async prepareStreamGeneration(
    ownerUserId: string,
    spaceId: string,
    conversationId: string,
    input: StreamMessageRequest,
    preferredLanguageHeader?: string,
  ): Promise<PreparedStreamResult> {
    const space = await this.requireOwnedSpace(ownerUserId, spaceId);
    if (space.archivedAt !== null) {
      throw new ConflictException({
        code: 'SPACE_ARCHIVED',
        message: 'Cannot send messages in an archived space',
      });
    }

    await this.requireActiveConversation(ownerUserId, spaceId, conversationId);

    // Deduplicate and validate optional documentIds filter without enumerating foreign documents.
    const deduplicatedDocIds = input.documentIds
      ? Array.from(new Set(input.documentIds))
      : undefined;
    if (deduplicatedDocIds) {
      const matchedDocs = await this.dbService
        .getDb()
        .select({ id: documents.id, status: documents.status })
        .from(documents)
        .where(
          and(
            eq(documents.ownerUserId, ownerUserId),
            eq(documents.knowledgeSpaceId, spaceId),
            inArray(documents.id, deduplicatedDocIds),
            ne(documents.status, 'deleting'),
            ne(documents.status, 'deleted'),
          ),
        );

      if (matchedDocs.length !== deduplicatedDocIds.length) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_ERROR',
          message: 'One or more documentIds are invalid for this space',
        });
      }

      const indexedCount = matchedDocs.filter((d) => d.status === 'indexed').length;
      if (indexedCount === 0) {
        throw new ConflictException({
          code: 'DOCUMENT_NOT_READY',
          message: 'Selected documents are not indexed yet',
        });
      }
    } else {
      const [indexedRow] = await this.dbService
        .getDb()
        .select({ total: count() })
        .from(documents)
        .where(
          and(
            eq(documents.ownerUserId, ownerUserId),
            eq(documents.knowledgeSpaceId, spaceId),
            eq(documents.status, 'indexed'),
          ),
        );
      if (Number(indexedRow?.total ?? 0) === 0) {
        throw new ConflictException({
          code: 'DOCUMENT_NOT_READY',
          message: 'No indexed documents exist in this space yet',
        });
      }
    }

    const { embeddingCredential, chatCredential, chatModel } = await this.resolveCredentials(
      ownerUserId,
      space.embeddingProvider as AiProviderId,
    );

    const detectedLang = detectDocumentLanguage(input.content);
    const answerLanguage: SupportedUiLanguage =
      detectedLang === 'ar'
        ? 'ar'
        : detectedLang === 'en'
          ? 'en'
          : preferredLanguageHeader === 'ar'
            ? 'ar'
            : 'en';

    const staleReapedEvents: GenerationStreamEvent[] = [];

    const txOutcome = await this.createTurnOrResolveIdempotency({
      ownerUserId,
      spaceId,
      conversationId,
      content: input.content,
      clientRequestId: input.clientRequestId,
      chatCredential,
      chatModel,
      staleReapedEvents,
    });

    // Publish terminal failed events for any stale streams reaped inside the lock.
    for (const evt of staleReapedEvents) {
      await this.streamBuffer.appendEvent(evt);
    }

    if (txOutcome.mode === 'reattach') {
      return txOutcome;
    }

    // Seed accepted (sequence = 1) into Redis Stream before returning so any immediate
    // reconnect sees sequence = 1 without race conditions.
    await this.streamBuffer.appendEvent({
      eventId: createEntityId(),
      generationId: txOutcome.generationId,
      sequence: 1,
      type: 'accepted',
      data: {
        conversationId,
        userMessageId: txOutcome.userMessageId,
        assistantMessageId: txOutcome.assistantMessageId,
        conversationTitle: txOutcome.conversationTitle,
        quotaMode: chatCredential.quotaMode,
        provider: chatCredential.provider,
      },
    });

    return {
      mode: 'new',
      generationId: txOutcome.generationId,
      conversationId,
      userMessageId: txOutcome.userMessageId,
      assistantMessageId: txOutcome.assistantMessageId,
      conversationTitle: txOutcome.conversationTitle,
      ownerUserId,
      spaceId,
      embeddingProvider: space.embeddingProvider as AiProviderId,
      embeddingModel: space.embeddingModel as EmbeddingModelId,
      embeddingCredential,
      chatCredential,
      chatModel,
      questionContent: input.content,
      documentIdsFilter: deduplicatedDocIds,
      answerLanguage,
    };
  }

  startDecoupledGeneration(prepared: PreparedNewGeneration): void {
    const abortController = new AbortController();
    const promise = this.executeGeneration(prepared, abortController).finally(() => {
      this.activeGenerations.delete(prepared.generationId);
    });
    this.activeGenerations.set(prepared.generationId, { abortController, promise });
  }

  async prepareReplayStream(
    ownerUserId: string,
    generationId: string,
  ): Promise<{ readonly generationId: string }> {
    const [msg] = await this.dbService
      .getDb()
      .select({
        id: messages.id,
        status: messages.status,
      })
      .from(messages)
      .where(and(eq(messages.ownerUserId, ownerUserId), eq(messages.generationId, generationId)))
      .limit(1);

    if (!msg) {
      throw new NotFoundException({
        code: 'GENERATION_NOT_FOUND',
        message: 'Generation not found',
      });
    }

    const exists = await this.streamBuffer.streamExists(generationId);
    const isTerminal =
      msg.status === 'completed' || msg.status === 'failed' || msg.status === 'cancelled';

    if (!exists && isTerminal) {
      throw new GoneException({
        code: 'STREAM_EXPIRED',
        message: 'Generation stream buffer has expired; reload conversation messages',
      });
    }

    return { generationId };
  }

  tailGenerationStream(
    generationId: string,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncIterable<GenerationStreamEvent> {
    return this.streamBuffer.tailEvents(generationId, afterSequence, signal);
  }

  async cancelGeneration(
    ownerUserId: string,
    generationId: string,
  ): Promise<CancelGenerationResponse> {
    const [msg] = await this.dbService
      .getDb()
      .select({
        id: messages.id,
        status: messages.status,
      })
      .from(messages)
      .where(and(eq(messages.ownerUserId, ownerUserId), eq(messages.generationId, generationId)))
      .limit(1);

    if (!msg) {
      throw new NotFoundException({
        code: 'GENERATION_NOT_FOUND',
        message: 'Generation not found',
      });
    }

    if (msg.status === 'completed' || msg.status === 'cancelled' || msg.status === 'failed') {
      return cancelGenerationResponseSchema.parse({
        generationId,
        status: msg.status,
      });
    }

    await this.streamBuffer.publishStreamAbort(generationId, 'user_requested');
    return cancelGenerationResponseSchema.parse({
      generationId,
      status: 'cancelling',
    });
  }

  private async executeGeneration(
    ctx: PreparedNewGeneration,
    rootAbort: AbortController,
  ): Promise<void> {
    const startedAtMs = Date.now();
    let sequence = 1; // 1 was accepted
    let abortReason: StreamAbortReason | null = null;

    const triggerAbort = (reason: StreamAbortReason) => {
      if (!abortReason) {
        abortReason = reason;
        rootAbort.abort(reason);
      }
    };

    const unsubscribeAbort = await this.streamBuffer.subscribeAbort(ctx.generationId, triggerAbort);

    try {
      // Check early abort flag before starting retrieval.
      const earlyAbort = await this.streamBuffer.getAbortFlag(ctx.generationId);
      if (earlyAbort) {
        triggerAbort(earlyAbort);
      }

      if (rootAbort.signal.aborted) {
        await this.commitAndPublishCancelled(
          ctx,
          '',
          [],
          0,
          0,
          Date.now() - startedAtMs,
          abortReason ?? 'user_requested',
          () => ++sequence,
        );
        return;
      }

      await this.dbService
        .getDb()
        .update(messages)
        .set({ status: 'streaming' })
        .where(and(eq(messages.id, ctx.assistantMessageId), eq(messages.status, 'pending')));

      // Load completed paired history turns for follow-up retrieval & LLM context.
      const completedTurns = await this.loadCompletedPairedTurns(
        ctx.ownerUserId,
        ctx.conversationId,
        ctx.userMessageId,
      );

      // Build follow-up retrieval text: prepend previous completed user turn without ever truncating current question.
      const lastTurn = completedTurns[completedTurns.length - 1];
      let rawQueryText = ctx.questionContent;
      if (lastTurn) {
        const remainingBudget = Math.max(
          0,
          RAG_CONFIG.maxQuestionChars - ctx.questionContent.length - 1,
        );
        if (remainingBudget > 0) {
          rawQueryText = `${lastTurn.user.slice(0, remainingBudget)}\n${ctx.questionContent}`;
        }
      }
      const normalizedQueryText = normalizeArabicSearchText(rawQueryText);

      // Run query embedding + hybrid retrieval under 15s retrieval timeout.
      const retrievalAbort = new AbortController();
      const onRootAbortForRetrieval = () => retrievalAbort.abort(rootAbort.signal.reason);
      rootAbort.signal.addEventListener('abort', onRootAbortForRetrieval, { once: true });
      const retrievalTimer = setTimeout(
        () => retrievalAbort.abort('retrieval_timeout'),
        RAG_CONFIG.retrievalTimeoutMs,
      );

      let matches: readonly RetrievedChunkMatch[] = [];
      let embedInputTokens = 0;

      try {
        const embedRes = await this.embeddingPort.embedBatch({
          credential: ctx.embeddingCredential,
          model: ctx.embeddingModel,
          purpose: 'query',
          texts: [rawQueryText],
          signal: retrievalAbort.signal,
        });
        embedInputTokens = embedRes.inputTokens;
        const queryVector = embedRes.vectors[0]!;

        matches = await this.retrievalPort.searchHybrid({
          ownerUserId: ctx.ownerUserId,
          knowledgeSpaceId: ctx.spaceId,
          embeddingProvider: ctx.embeddingProvider,
          embeddingModel: ctx.embeddingModel,
          queryVector1536: queryVector,
          rawQueryText,
          normalizedQueryText,
          languageHint: ctx.answerLanguage,
          limit: RAG_CONFIG.maxContextChunks,
          documentIdsFilter: ctx.documentIdsFilter,
        });
      } finally {
        clearTimeout(retrievalTimer);
        rootAbort.signal.removeEventListener('abort', onRootAbortForRetrieval);
      }

      // Record embedding usage_ledger row idempotently.
      await this.recordUsageLedger({
        ownerUserId: ctx.ownerUserId,
        quotaMode: ctx.embeddingCredential.quotaMode,
        operation: 'embedding',
        provider: ctx.embeddingProvider,
        model: ctx.embeddingModel,
        inputTokens: embedInputTokens,
        outputTokens: 0,
        idempotencyKey: `chat_embed_${ctx.generationId}`,
        referenceId: ctx.assistantMessageId,
      });

      // Check abort flag again before LLM start.
      const preLlmAbort = await this.streamBuffer.getAbortFlag(ctx.generationId);
      if (preLlmAbort) {
        triggerAbort(preLlmAbort);
      }
      if (rootAbort.signal.aborted) {
        await this.commitAndPublishCancelled(
          ctx,
          '',
          [],
          0,
          0,
          Date.now() - startedAtMs,
          abortReason ?? 'user_requested',
          () => ++sequence,
        );
        return;
      }

      // Pre-gate insufficient evidence check: skip LLM & 'chat' usage_ledger when evidence is absent.
      const hasLexicalHit = matches.some((m) => m.lexicalRank !== null);
      const bestCosineSimilarity = matches.reduce((best, m) => {
        if (m.semanticDistance === null) {
          return best;
        }
        return Math.max(best, 1 - m.semanticDistance);
      }, -1);

      if (
        matches.length === 0 ||
        (!hasLexicalHit && bestCosineSimilarity < RAG_CONFIG.minCosineSimilarityFloor)
      ) {
        const refusalText = getInsufficientEvidenceMessage(ctx.answerLanguage);
        await this.streamBuffer.appendEvent({
          eventId: createEntityId(),
          generationId: ctx.generationId,
          sequence: ++sequence,
          type: 'token',
          data: { delta: refusalText },
        });
        await this.commitAndPublishCompleted({
          ctx,
          content: refusalText,
          groundingStatus: 'insufficient_evidence',
          verifiedCitations: [],
          inputTokens: 0,
          outputTokens: 0,
          latencyMs: Date.now() - startedAtMs,
          skipChatLedger: true,
          nextSeq: () => ++sequence,
        });
        return;
      }

      // Assemble hardened XML-fenced prompt and trimmed history.
      const assembled = this.promptAssembler.assemble({
        matches,
        answerLanguage: ctx.answerLanguage,
      });
      const history = this.promptAssembler.trimHistory(completedTurns);

      const pendingCitationEvents: GenerationStreamEvent[] = [];
      const verifiedCitations: Array<{
        readonly id: string;
        readonly rank: number;
        readonly match: RetrievedChunkMatch;
      }> = [];

      const filter = new CitationMarkerFilter(
        assembled.packedMatches.length,
        ctx.answerLanguage,
        (rank) => {
          const match = assembled.packedMatches[rank - 1];
          if (!match) {
            return;
          }
          const citationId = createEntityId();
          verifiedCitations.push({ id: citationId, rank, match });
          pendingCitationEvents.push({
            eventId: createEntityId(),
            generationId: ctx.generationId,
            sequence: 0, // assigned right before append
            type: 'citation',
            data: {
              citationId,
              rank,
              documentId: match.documentId,
              chunkId: match.chunkId,
              documentTitle: match.documentTitle,
              pageNumber: match.pageNumber,
              pageEnd: match.pageEnd,
              sectionPath: match.sectionPath,
              excerpt: match.content,
              relevanceScore: match.fusedRrfScore,
            },
          });
        },
      );

      // Stream from LlmProviderPort under 60s generation timeout.
      const llmAbort = new AbortController();
      const onRootAbortForLlm = () => llmAbort.abort(rootAbort.signal.reason);
      rootAbort.signal.addEventListener('abort', onRootAbortForLlm, { once: true });
      const llmTimer = setTimeout(
        () => llmAbort.abort('generation_timeout'),
        RAG_CONFIG.generationTimeoutMs,
      );

      let inputTokens = 0;
      let outputTokens = 0;
      let finishReason: 'stop' | 'length' | 'cancelled' | 'content_filter' = 'stop';

      try {
        for await (const chunk of this.llmPort.streamGroundedChat({
          credential: ctx.chatCredential,
          model: ctx.chatModel,
          systemInstruction: assembled.systemInstruction,
          userQuestion: ctx.questionContent,
          evidencePassages: assembled.evidencePassages,
          formattedEvidenceBlock: assembled.formattedEvidenceBlock,
          history,
          maxOutputTokens: RAG_CONFIG.maxOutputTokens,
          signal: llmAbort.signal,
        })) {
          if (chunk.type === 'token') {
            const safeDelta = filter.push(chunk.delta);
            if (safeDelta.length > 0) {
              await this.streamBuffer.appendEvent({
                eventId: createEntityId(),
                generationId: ctx.generationId,
                sequence: ++sequence,
                type: 'token',
                data: { delta: safeDelta },
              });
            }
            while (pendingCitationEvents.length > 0) {
              const rawCit = pendingCitationEvents.shift()!;
              await this.streamBuffer.appendEvent({
                ...rawCit,
                sequence: ++sequence,
              });
            }
          } else {
            inputTokens = chunk.inputTokens;
            outputTokens = chunk.outputTokens;
            finishReason = chunk.finishReason;
          }
        }
      } finally {
        clearTimeout(llmTimer);
        rootAbort.signal.removeEventListener('abort', onRootAbortForLlm);
      }

      const tailDelta = filter.flush();
      if (tailDelta.length > 0) {
        await this.streamBuffer.appendEvent({
          eventId: createEntityId(),
          generationId: ctx.generationId,
          sequence: ++sequence,
          type: 'token',
          data: { delta: tailDelta },
        });
      }
      while (pendingCitationEvents.length > 0) {
        const rawCit = pendingCitationEvents.shift()!;
        await this.streamBuffer.appendEvent({
          ...rawCit,
          sequence: ++sequence,
        });
      }

      const finalContent = filter.fullText;
      const finalCitations = filter.isInsufficientEvidence ? [] : verifiedCitations;
      if (outputTokens === 0 && finalContent.length > 0) {
        outputTokens = this.promptAssembler.countTokens(finalContent);
      }

      if (llmAbort.signal.aborted && llmAbort.signal.reason === 'generation_timeout') {
        await this.commitAndPublishFailed(
          ctx,
          finalContent,
          finalCitations,
          'GENERATION_TIMEOUT',
          true,
          'Generation timed out',
          inputTokens,
          outputTokens,
          Date.now() - startedAtMs,
          () => ++sequence,
        );
        return;
      }

      if (rootAbort.signal.aborted || finishReason === 'cancelled') {
        await this.commitAndPublishCancelled(
          ctx,
          finalContent,
          finalCitations,
          inputTokens,
          outputTokens,
          Date.now() - startedAtMs,
          abortReason ?? 'user_requested',
          () => ++sequence,
        );
        return;
      }

      if (finishReason === 'content_filter') {
        await this.commitAndPublishFailed(
          ctx,
          finalContent,
          finalCitations,
          'CONTENT_FILTERED',
          false,
          'Response blocked by safety filter',
          inputTokens,
          outputTokens,
          Date.now() - startedAtMs,
          () => ++sequence,
        );
        return;
      }

      const groundingStatus: GroundingStatus =
        filter.isInsufficientEvidence || finalCitations.length === 0
          ? 'insufficient_evidence'
          : 'grounded';

      await this.commitAndPublishCompleted({
        ctx,
        content: finalContent,
        groundingStatus,
        verifiedCitations: finalCitations,
        inputTokens,
        outputTokens,
        latencyMs: Date.now() - startedAtMs,
        skipChatLedger: false,
        nextSeq: () => ++sequence,
      });
    } catch (error) {
      const reason = rootAbort.signal.reason;
      if (reason === 'retrieval_timeout' || reason === 'generation_timeout') {
        await this.commitAndPublishFailed(
          ctx,
          '',
          [],
          'GENERATION_TIMEOUT',
          true,
          'Generation timed out',
          0,
          0,
          Date.now() - startedAtMs,
          () => ++sequence,
        );
      } else if (rootAbort.signal.aborted) {
        await this.commitAndPublishCancelled(
          ctx,
          '',
          [],
          0,
          0,
          Date.now() - startedAtMs,
          abortReason ?? 'user_requested',
          () => ++sequence,
        );
      } else {
        const mapped = mapProviderErrorToChatFailure(error);
        this.logger.warn(
          JSON.stringify({
            event: 'chat_generation_failed',
            conversationId: ctx.conversationId,
            generationId: ctx.generationId,
            errorCode: mapped.code,
            latencyMs: Date.now() - startedAtMs,
          }),
        );
        await this.commitAndPublishFailed(
          ctx,
          '',
          [],
          mapped.code,
          mapped.retryable,
          mapped.message,
          0,
          0,
          Date.now() - startedAtMs,
          () => ++sequence,
        );
      }
    } finally {
      await unsubscribeAbort();
    }
  }

  private async commitAndPublishCompleted(params: {
    readonly ctx: PreparedNewGeneration;
    readonly content: string;
    readonly groundingStatus: GroundingStatus;
    readonly verifiedCitations: ReadonlyArray<{
      readonly id: string;
      readonly rank: number;
      readonly match: RetrievedChunkMatch;
    }>;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly latencyMs: number;
    readonly skipChatLedger: boolean;
    readonly nextSeq: () => number;
  }): Promise<void> {
    const { ctx } = params;
    await this.dbService.withTransaction(async (tx) => {
      const updated = await tx
        .update(messages)
        .set({
          content: params.content,
          status: 'completed',
          groundingStatus: params.groundingStatus,
          promptVersion: RAG_CONFIG.activePromptVersion,
          inputTokens: params.inputTokens,
          outputTokens: params.outputTokens,
          latencyMs: params.latencyMs,
          completedAt: new Date(),
        })
        .where(
          and(
            eq(messages.id, ctx.assistantMessageId),
            inArray(messages.status, ['pending', 'streaming']),
          ),
        )
        .returning({ id: messages.id });

      if (updated.length > 0 && params.verifiedCitations.length > 0) {
        await tx
          .insert(messageCitations)
          .values(
            params.verifiedCitations.map((c) => ({
              id: c.id,
              ownerUserId: ctx.ownerUserId,
              assistantMessageId: ctx.assistantMessageId,
              documentId: c.match.documentId,
              chunkId: c.match.chunkId,
              rank: c.rank,
              quoteStart: null,
              quoteEnd: null,
              relevanceScore: c.match.fusedRrfScore,
            })),
          )
          .onConflictDoNothing();
      }
    });

    if (!params.skipChatLedger) {
      await this.recordUsageLedger({
        ownerUserId: ctx.ownerUserId,
        quotaMode: ctx.chatCredential.quotaMode,
        operation: 'chat',
        provider: ctx.chatCredential.provider,
        model: ctx.chatModel,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        idempotencyKey: `chat_gen_${ctx.generationId}`,
        referenceId: ctx.assistantMessageId,
      });
    }

    await this.streamBuffer.appendEvent({
      eventId: createEntityId(),
      generationId: ctx.generationId,
      sequence: params.nextSeq(),
      type: 'usage',
      data: {
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
      },
    });
    await this.streamBuffer.appendEvent({
      eventId: createEntityId(),
      generationId: ctx.generationId,
      sequence: params.nextSeq(),
      type: 'completed',
      data: {
        assistantMessageId: ctx.assistantMessageId,
        groundingStatus: params.groundingStatus,
      },
    });
  }

  private async commitAndPublishCancelled(
    ctx: PreparedNewGeneration,
    partialContent: string,
    verifiedCitations: ReadonlyArray<{
      readonly id: string;
      readonly rank: number;
      readonly match: RetrievedChunkMatch;
    }>,
    inputTokens: number,
    outputTokens: number,
    latencyMs: number,
    reason: StreamAbortReason,
    nextSeq: () => number,
  ): Promise<void> {
    await this.dbService.withTransaction(async (tx) => {
      const updated = await tx
        .update(messages)
        .set({
          content: partialContent,
          status: 'cancelled',
          promptVersion: RAG_CONFIG.activePromptVersion,
          inputTokens,
          outputTokens,
          latencyMs,
          completedAt: new Date(),
        })
        .where(
          and(
            eq(messages.id, ctx.assistantMessageId),
            inArray(messages.status, ['pending', 'streaming']),
          ),
        )
        .returning({ id: messages.id });

      if (updated.length > 0 && verifiedCitations.length > 0) {
        await tx
          .insert(messageCitations)
          .values(
            verifiedCitations.map((c) => ({
              id: c.id,
              ownerUserId: ctx.ownerUserId,
              assistantMessageId: ctx.assistantMessageId,
              documentId: c.match.documentId,
              chunkId: c.match.chunkId,
              rank: c.rank,
              quoteStart: null,
              quoteEnd: null,
              relevanceScore: c.match.fusedRrfScore,
            })),
          )
          .onConflictDoNothing();
      }
    });

    await this.streamBuffer.appendEvent({
      eventId: createEntityId(),
      generationId: ctx.generationId,
      sequence: nextSeq(),
      type: 'cancelled',
      data: {
        assistantMessageId: ctx.assistantMessageId,
        reason,
      },
    });
  }

  private async commitAndPublishFailed(
    ctx: PreparedNewGeneration,
    partialContent: string,
    verifiedCitations: ReadonlyArray<{
      readonly id: string;
      readonly rank: number;
      readonly match: RetrievedChunkMatch;
    }>,
    errorCode: ChatFailureCode,
    retryable: boolean,
    message: string,
    inputTokens: number,
    outputTokens: number,
    latencyMs: number,
    nextSeq: () => number,
  ): Promise<void> {
    await this.dbService.withTransaction(async (tx) => {
      const updated = await tx
        .update(messages)
        .set({
          content: partialContent,
          status: 'failed',
          failureCode: errorCode,
          promptVersion: RAG_CONFIG.activePromptVersion,
          inputTokens,
          outputTokens,
          latencyMs,
          completedAt: new Date(),
        })
        .where(
          and(
            eq(messages.id, ctx.assistantMessageId),
            inArray(messages.status, ['pending', 'streaming']),
          ),
        )
        .returning({ id: messages.id });

      if (updated.length > 0 && verifiedCitations.length > 0) {
        await tx
          .insert(messageCitations)
          .values(
            verifiedCitations.map((c) => ({
              id: c.id,
              ownerUserId: ctx.ownerUserId,
              assistantMessageId: ctx.assistantMessageId,
              documentId: c.match.documentId,
              chunkId: c.match.chunkId,
              rank: c.rank,
              quoteStart: null,
              quoteEnd: null,
              relevanceScore: c.match.fusedRrfScore,
            })),
          )
          .onConflictDoNothing();
      }
    });

    await this.streamBuffer.appendEvent({
      eventId: createEntityId(),
      generationId: ctx.generationId,
      sequence: nextSeq(),
      type: 'failed',
      data: {
        assistantMessageId: ctx.assistantMessageId,
        errorCode,
        retryable,
        message,
      },
    });
  }

  private async createTurnOrResolveIdempotency(params: {
    readonly ownerUserId: string;
    readonly spaceId: string;
    readonly conversationId: string;
    readonly content: string;
    readonly clientRequestId: string;
    readonly chatCredential: ResolvedAiCredential;
    readonly chatModel: string;
    readonly staleReapedEvents: GenerationStreamEvent[];
  }): Promise<
    | PreparedReattachGeneration
    | {
        readonly mode: 'new';
        readonly generationId: string;
        readonly userMessageId: string;
        readonly assistantMessageId: string;
        readonly conversationTitle: string;
      }
  > {
    try {
      return await this.dbService.withTransaction(async (tx) => {
        // Lock the user's 1:1 quota_balances row to serialize active-stream concurrency checks.
        await tx.execute(
          sql`SELECT owner_user_id FROM quota_balances WHERE owner_user_id = ${params.ownerUserId} FOR UPDATE`,
        );

        const existingIdempotent = await this.lookupIdempotentTurn(
          tx,
          params.ownerUserId,
          params.conversationId,
          params.clientRequestId,
        );
        if (existingIdempotent) {
          return existingIdempotent;
        }

        // Reap stale streams older than staleStreamReaperSeconds (120s).
        const staleRows = await tx
          .update(messages)
          .set({
            status: 'failed',
            failureCode: 'GENERATION_TIMEOUT',
            completedAt: new Date(),
          })
          .where(
            and(
              eq(messages.ownerUserId, params.ownerUserId),
              inArray(messages.status, ['pending', 'streaming']),
              sql`${messages.createdAt} < NOW() - (${RAG_CONFIG.staleStreamReaperSeconds} * interval '1 second')`,
            ),
          )
          .returning({
            id: messages.id,
            generationId: messages.generationId,
          });

        for (const stale of staleRows) {
          if (stale.generationId) {
            params.staleReapedEvents.push({
              eventId: createEntityId(),
              generationId: stale.generationId,
              sequence: 999_999,
              type: 'failed',
              data: {
                assistantMessageId: stale.id,
                errorCode: 'GENERATION_TIMEOUT',
                retryable: true,
                message: 'Generation timed out',
              },
            });
          }
        }

        const [activeCountRow] = await tx
          .select({ total: count() })
          .from(messages)
          .where(
            and(
              eq(messages.ownerUserId, params.ownerUserId),
              eq(messages.role, 'assistant'),
              inArray(messages.status, ['pending', 'streaming']),
            ),
          );

        if (Number(activeCountRow?.total ?? 0) >= RAG_CONFIG.maxConcurrentStreamsPerUser) {
          throw new ConflictException({
            code: 'CONCURRENCY_LIMIT_REACHED',
            message: `At most ${RAG_CONFIG.maxConcurrentStreamsPerUser} concurrent streams are allowed`,
          });
        }

        const [convRow] = await tx
          .select({
            id: conversations.id,
            title: conversations.title,
            titleIsAuto: conversations.titleIsAuto,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, params.conversationId),
              eq(conversations.ownerUserId, params.ownerUserId),
            ),
          )
          .limit(1);

        let finalTitle = convRow?.title ?? 'New chat';
        const now = new Date();
        if (convRow?.titleIsAuto) {
          finalTitle = formatAutoConversationTitle(params.content);
          await tx
            .update(conversations)
            .set({ title: finalTitle, titleIsAuto: false, updatedAt: now })
            .where(eq(conversations.id, params.conversationId));
        } else {
          await tx
            .update(conversations)
            .set({ updatedAt: now })
            .where(eq(conversations.id, params.conversationId));
        }

        const userMessageId = createEntityId();
        const assistantMessageId = createEntityId();
        const generationId = createEntityId();
        const assistantCreatedAt = new Date(now.getTime() + 1);

        await tx.insert(messages).values({
          id: userMessageId,
          conversationId: params.conversationId,
          ownerUserId: params.ownerUserId,
          role: 'user',
          content: params.content,
          status: 'completed',
          clientRequestId: params.clientRequestId,
          createdAt: now,
          completedAt: now,
        });

        await tx.insert(messages).values({
          id: assistantMessageId,
          conversationId: params.conversationId,
          ownerUserId: params.ownerUserId,
          role: 'assistant',
          content: '',
          status: 'pending',
          generationId,
          modelProvider: params.chatCredential.provider,
          modelName: params.chatModel,
          promptVersion: RAG_CONFIG.activePromptVersion,
          replyToMessageId: userMessageId,
          createdAt: assistantCreatedAt,
        });

        return {
          mode: 'new',
          generationId,
          userMessageId,
          assistantMessageId,
          conversationTitle: finalTitle,
        };
      });
    } catch (error) {
      // Handle concurrent duplicate clientRequestId hitting unique index 23505 cleanly.
      const pgCode =
        (error as { code?: string; cause?: { code?: string } })?.code ??
        (error as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        const existing = await this.lookupIdempotentTurn(
          this.dbService.getDb(),
          params.ownerUserId,
          params.conversationId,
          params.clientRequestId,
        );
        if (existing) {
          return existing;
        }
      }
      throw error;
    }
  }

  private async lookupIdempotentTurn(
    executor: AppDatabase | AppTransaction,
    ownerUserId: string,
    conversationId: string,
    clientRequestId: string,
  ): Promise<PreparedReattachGeneration | null> {
    const [existingUserMsg] = await executor
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
      })
      .from(messages)
      .where(
        and(eq(messages.ownerUserId, ownerUserId), eq(messages.clientRequestId, clientRequestId)),
      )
      .limit(1);

    if (!existingUserMsg) {
      return null;
    }

    if (existingUserMsg.conversationId !== conversationId) {
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'clientRequestId already used in another conversation',
        details: { conversationId: existingUserMsg.conversationId },
      });
    }

    const [pairedAssistant] = await executor
      .select({
        id: messages.id,
        status: messages.status,
        generationId: messages.generationId,
      })
      .from(messages)
      .where(
        and(
          eq(messages.ownerUserId, ownerUserId),
          eq(messages.replyToMessageId, existingUserMsg.id),
        ),
      )
      .limit(1);

    if (
      pairedAssistant &&
      pairedAssistant.generationId &&
      (pairedAssistant.status === 'pending' || pairedAssistant.status === 'streaming')
    ) {
      return {
        mode: 'reattach',
        generationId: pairedAssistant.generationId,
        afterSequence: 0,
      };
    }

    throw new ConflictException({
      code: 'CONFLICT',
      message: 'Message request already completed',
      details: {
        conversationId: existingUserMsg.conversationId,
        generationId: pairedAssistant?.generationId ?? null,
        assistantMessageId: pairedAssistant?.id ?? null,
      },
    });
  }

  private async loadCompletedPairedTurns(
    ownerUserId: string,
    conversationId: string,
    excludeUserMessageId: string,
  ): Promise<Array<{ readonly user: string; readonly assistant: string }>> {
    const result = await this.dbService.getDb().execute(sql`
      SELECT
        u.content AS user_content,
        a.content AS assistant_content
      FROM messages a
      INNER JOIN messages u
        ON u.id = a.reply_to_message_id AND u.owner_user_id = a.owner_user_id
      WHERE a.owner_user_id = ${ownerUserId}
        AND a.conversation_id = ${conversationId}::uuid
        AND a.role = 'assistant'
        AND a.status = 'completed'
        AND u.id <> ${excludeUserMessageId}::uuid
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${RAG_CONFIG.maxHistoryTurns}
    `);

    const rows = result.rows as unknown as Array<{
      user_content: string;
      assistant_content: string;
    }>;
    return rows.reverse().map((r) => ({
      user: r.user_content,
      assistant: r.assistant_content,
    }));
  }

  private async resolveCredentials(
    ownerUserId: string,
    spaceEmbeddingProvider: AiProviderId,
  ): Promise<{
    readonly embeddingCredential: ResolvedAiCredential;
    readonly chatCredential: ResolvedAiCredential;
    readonly chatModel: string;
  }> {
    const aiMode = this.config.get('AI_PROVIDER_MODE', { infer: true });
    const [profile] = await this.dbService
      .getDb()
      .select({ activeQuotaMode: userProfiles.activeQuotaMode })
      .from(userProfiles)
      .where(eq(userProfiles.userId, ownerUserId))
      .limit(1);

    const quotaMode: AccountQuotaMode = profile?.activeQuotaMode === 'managed' ? 'managed' : 'byok';

    if (aiMode === 'stub') {
      const stubCred: ResolvedAiCredential = {
        quotaMode,
        provider: spaceEmbeddingProvider,
        apiKey: 'stub_non_network_credential',
      };
      return {
        embeddingCredential: stubCred,
        chatCredential: stubCred,
        chatModel: chatModelForProvider(spaceEmbeddingProvider),
      };
    }

    const activeKeys = await this.dbService
      .getDb()
      .select()
      .from(userApiKeys)
      .where(and(eq(userApiKeys.ownerUserId, ownerUserId), eq(userApiKeys.healthStatus, 'active')));

    const decryptRow = async (row: (typeof activeKeys)[number]): Promise<ResolvedAiCredential> => {
      const plaintext = await this.credentialVault.decryptByokSecret({
        userId: ownerUserId,
        keyRecordId: row.id,
        provider: row.provider as AiProviderId,
        envelope: {
          masterKeyVersion: row.masterKeyVersion,
          wrappedDekBase64: row.wrappedDekBase64,
          dekWrapIvBase64: row.dekWrapIvBase64,
          dekWrapAuthTagBase64: row.dekWrapAuthTagBase64,
          ciphertextBase64: row.ciphertextBase64,
          payloadIvBase64: row.payloadIvBase64,
          payloadAuthTagBase64: row.payloadAuthTagBase64,
        },
      });
      return {
        quotaMode: 'byok',
        provider: row.provider as AiProviderId,
        apiKey: plaintext,
        keyRecordId: row.id,
      };
    };

    const matchingByok = activeKeys.find((k) => k.provider === spaceEmbeddingProvider);
    const anyByok = activeKeys[0];
    const managedOpenAiKey = this.config.get('OPENAI_API_KEY', { infer: true });
    const managedGeminiKey = this.config.get('GEMINI_API_KEY', { infer: true });

    let embeddingCredential: ResolvedAiCredential | null = null;
    if (matchingByok) {
      embeddingCredential = await decryptRow(matchingByok);
    } else if (quotaMode === 'managed') {
      const key = spaceEmbeddingProvider === 'openai' ? managedOpenAiKey : managedGeminiKey;
      if (key) {
        embeddingCredential = {
          quotaMode: 'managed',
          provider: spaceEmbeddingProvider,
          apiKey: key,
        };
      }
    }

    if (!embeddingCredential) {
      throw new ConflictException({
        code: 'BYOK_KEY_REQUIRED',
        message: `An active ${spaceEmbeddingProvider} API key is required for this space`,
      });
    }

    let chatCredential: ResolvedAiCredential | null = null;
    if (matchingByok) {
      chatCredential = embeddingCredential;
    } else if (anyByok) {
      chatCredential = await decryptRow(anyByok);
    } else if (quotaMode === 'managed' && managedOpenAiKey) {
      chatCredential = {
        quotaMode: 'managed',
        provider: 'openai',
        apiKey: managedOpenAiKey,
      };
    }

    if (!chatCredential) {
      throw new ConflictException({
        code: 'BYOK_KEY_REQUIRED',
        message: 'An active OpenAI or Gemini API key is required to chat',
      });
    }

    return {
      embeddingCredential,
      chatCredential,
      chatModel: chatModelForProvider(chatCredential.provider),
    };
  }

  private async recordUsageLedger(params: {
    readonly ownerUserId: string;
    readonly quotaMode: AccountQuotaMode;
    readonly operation: 'embedding' | 'chat';
    readonly provider: AiProviderId;
    readonly model: string;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly idempotencyKey: string;
    readonly referenceId: string;
  }): Promise<void> {
    const estimatedMicroUsd = estimateUsageMicroUsd({
      quotaMode: params.quotaMode,
      model: params.model,
      inputTokens: params.inputTokens,
      outputTokens: params.outputTokens,
    });

    await this.dbService
      .getDb()
      .insert(usageLedger)
      .values({
        id: createEntityId(),
        ownerUserId: params.ownerUserId,
        quotaMode: params.quotaMode,
        operation: params.operation,
        provider: params.provider,
        model: params.model,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        estimatedMicroUsd,
        idempotencyKey: params.idempotencyKey,
        referenceId: params.referenceId,
      })
      .onConflictDoNothing();
  }

  private async requireOwnedSpace(ownerUserId: string, spaceId: string) {
    const [space] = await this.dbService
      .getDb()
      .select({
        id: knowledgeSpaces.id,
        embeddingProvider: knowledgeSpaces.embeddingProvider,
        embeddingModel: knowledgeSpaces.embeddingModel,
        archivedAt: knowledgeSpaces.archivedAt,
        deletingAt: knowledgeSpaces.deletingAt,
      })
      .from(knowledgeSpaces)
      .where(
        and(
          eq(knowledgeSpaces.id, spaceId),
          eq(knowledgeSpaces.ownerUserId, ownerUserId),
          isNull(knowledgeSpaces.deletingAt),
        ),
      )
      .limit(1);

    if (!space) {
      throw new NotFoundException({
        code: 'SPACE_NOT_FOUND',
        message: 'Knowledge space not found',
      });
    }
    return space;
  }

  private async requireActiveConversation(
    ownerUserId: string,
    spaceId: string,
    conversationId: string,
  ) {
    const [conv] = await this.dbService
      .getDb()
      .select({
        id: conversations.id,
        title: conversations.title,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.knowledgeSpaceId, spaceId),
          eq(conversations.ownerUserId, ownerUserId),
          isNull(conversations.archivedAt),
          isNull(conversations.deletingAt),
        ),
      )
      .limit(1);

    if (!conv) {
      throw new NotFoundException({
        code: 'CONVERSATION_NOT_FOUND',
        message: 'Conversation not found',
      });
    }
    return conv;
  }
}
