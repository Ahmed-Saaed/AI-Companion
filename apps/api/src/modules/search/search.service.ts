/**
 * WHY SearchService ORCHESTRATES CACHE, USAGE LEDGER, AND EXACT DEGRADATION HERE:
 * 1. Space ownership is verified first (404 SPACE_NOT_FOUND for missing/unowned/deleting
 *    spaces; archived spaces remain read-only searchable).
 * 2. When indexedDocumentCount === 0, search returns immediately without burning an
 *    embedding API call, while still surfacing processingDocumentCount for calm UI states.
 * 3. Hybrid mode resolves credentials (409 BYOK_KEY_REQUIRED if missing in live mode),
 *    checks the 5-minute hashed Redis query vector cache, and falls back cleanly to exact
 *    lexical search (degradedToExact: true) on embedding timeouts, network failures, or 5xx.
 * 4. Raw queries and chunk contents are never logged in pino logs.
 */
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  createEntityId,
  detectDocumentLanguage,
  normalizeArabicSearchText,
  SEARCH_CONFIG,
  searchSpaceResponseSchema,
  type AiProviderId,
  type EmbeddingModelId,
  type RetrievalLanguageHint,
  type SearchFormatFilter,
  type SearchMode,
  type SearchSpaceRequest,
  type SearchSpaceResponse,
  type SupportedSourceFormat,
} from '@ai-companion/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { AiCredentialResolverService } from '../../infrastructure/ai/ai-credential-resolver.service.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  documents,
  knowledgeSpaces,
  usageLedger,
} from '../../infrastructure/database/schema/index.js';
import {
  EMBEDDING_PROVIDER_PORT,
  NormalizedProviderException,
  VECTOR_RETRIEVAL_PORT,
  type EmbeddingProviderPort,
  type VectorRetrievalPort,
} from '../../infrastructure/ports/index.js';
import { estimateUsageMicroUsd } from '../chat/chat.pricing.js';
import { RedisQueryEmbeddingCache } from './redis-query-embedding-cache.js';
import { buildSearchExcerpt } from './search-excerpt.js';

function mapFormatFilters(
  formats: readonly SearchFormatFilter[] | undefined,
): SupportedSourceFormat[] | undefined {
  if (!formats || formats.length === 0) {
    return undefined;
  }
  const expanded = new Set<SupportedSourceFormat>();
  for (const filter of formats) {
    if (filter === 'book') {
      expanded.add('pdf');
      expanded.add('epub');
    } else if (filter === 'note') {
      expanded.add('txt');
      expanded.add('md');
    }
  }
  return Array.from(expanded);
}

function isDegradableEmbeddingError(err: unknown): boolean {
  if (err instanceof NormalizedProviderException) {
    return err.code === 'PROVIDER_TIMEOUT' || err.code === 'PROVIDER_UNAVAILABLE';
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return true;
    }
    const msg = err.message.toLowerCase();
    if (
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('fetch failed') ||
      msg.includes('econnreset') ||
      msg.includes('econnrefused') ||
      msg.includes('enotfound') ||
      msg.includes('network')
    ) {
      return true;
    }
  }
  return false;
}

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly credentialResolver: AiCredentialResolverService,
    private readonly queryVectorCache: RedisQueryEmbeddingCache,
    @Inject(EMBEDDING_PROVIDER_PORT) private readonly embeddingPort: EmbeddingProviderPort,
    @Inject(VECTOR_RETRIEVAL_PORT) private readonly retrievalPort: VectorRetrievalPort,
  ) {}

  async searchSpace(
    ownerUserId: string,
    spaceId: string,
    request: SearchSpaceRequest,
  ): Promise<SearchSpaceResponse> {
    const [space] = await this.dbService
      .getDb()
      .select({
        id: knowledgeSpaces.id,
        embeddingProvider: knowledgeSpaces.embeddingProvider,
        embeddingModel: knowledgeSpaces.embeddingModel,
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

    const [docCounts] = await this.dbService
      .getDb()
      .select({
        indexedCount: sql<number>`COUNT(*) FILTER (WHERE ${documents.status} = 'indexed')::integer`,
        processingCount: sql<number>`COUNT(*) FILTER (WHERE ${documents.status} IN ('uploaded', 'queued', 'extracting', 'chunking', 'embedding'))::integer`,
      })
      .from(documents)
      .where(and(eq(documents.knowledgeSpaceId, spaceId), eq(documents.ownerUserId, ownerUserId)));

    const indexedDocumentCount = Number(docCounts?.indexedCount ?? 0);
    const processingDocumentCount = Number(docCounts?.processingCount ?? 0);

    if (indexedDocumentCount === 0) {
      return searchSpaceResponseSchema.parse({
        queryModeUsed: request.mode,
        degradedToExact: false,
        indexedDocumentCount,
        processingDocumentCount,
        totalReturned: 0,
        results: [],
      });
    }

    const embeddingProvider = space.embeddingProvider as AiProviderId;
    const embeddingModel = space.embeddingModel as EmbeddingModelId;
    const normalizedQueryText = normalizeArabicSearchText(request.query);
    const detectedLang = detectDocumentLanguage(request.query);
    const languageHint: RetrievalLanguageHint =
      detectedLang === 'ar' ? 'ar' : detectedLang === 'en' ? 'en' : 'auto';
    const formatsFilter = mapFormatFilters(request.filters?.formats);

    let queryModeUsed: SearchMode = request.mode;
    let degradedToExact = false;
    let queryVector1536: readonly number[] | undefined;

    if (request.mode === 'hybrid') {
      const { credential, aiMode } = await this.credentialResolver.resolveEmbeddingCredential(
        ownerUserId,
        embeddingProvider,
      );

      const cachedVector = await this.queryVectorCache.get(embeddingModel, request.query);
      if (cachedVector) {
        queryVector1536 = cachedVector;
      } else {
        try {
          const embedRes = await this.embeddingPort.embedBatch({
            credential,
            model: embeddingModel,
            purpose: 'query',
            texts: [request.query],
            signal: AbortSignal.timeout(SEARCH_CONFIG.embeddingTimeoutMs),
          });
          const vec = embedRes.vectors[0];
          if (!vec) {
            throw new Error('Embedding provider returned an empty vector array');
          }
          queryVector1536 = vec;

          await this.queryVectorCache.set(embeddingModel, request.query, vec);

          if (aiMode === 'live') {
            const inputTokens =
              embedRes.inputTokens > 0
                ? embedRes.inputTokens
                : Math.max(1, Math.ceil(request.query.length / 4));
            const estimatedMicroUsd = estimateUsageMicroUsd({
              quotaMode: credential.quotaMode,
              model: embeddingModel,
              inputTokens,
              outputTokens: 0,
            });
            await this.dbService
              .getDb()
              .insert(usageLedger)
              .values({
                id: createEntityId(),
                ownerUserId,
                quotaMode: credential.quotaMode,
                operation: 'embedding',
                provider: embeddingProvider,
                model: embeddingModel,
                inputTokens,
                outputTokens: 0,
                estimatedMicroUsd,
                idempotencyKey: `search-embed:${createEntityId()}`,
                referenceId: space.id,
              })
              .onConflictDoNothing();
          }
        } catch (err) {
          if (isDegradableEmbeddingError(err)) {
            this.logger.warn(
              {
                spaceId,
                embeddingProvider,
                embeddingModel,
                reason:
                  err instanceof NormalizedProviderException ? err.code : 'network_or_timeout',
              },
              'Search embedding failed; degrading cleanly to exact lexical search',
            );
            queryModeUsed = 'exact';
            degradedToExact = true;
            queryVector1536 = undefined;
          } else {
            throw err;
          }
        }
      }
    }

    const matches = await this.retrievalPort.searchHybrid({
      ownerUserId,
      knowledgeSpaceId: space.id,
      embeddingProvider,
      embeddingModel,
      ...(queryVector1536 ? { queryVector1536 } : {}),
      rawQueryText: request.query,
      normalizedQueryText,
      languageHint,
      limit: request.limit,
      mode: queryModeUsed,
      ...(request.filters?.documentIds ? { documentIdsFilter: request.filters.documentIds } : {}),
      ...(formatsFilter ? { formatsFilter } : {}),
      semanticTopK: SEARCH_CONFIG.semanticTopK,
      lexicalTopK: SEARCH_CONFIG.lexicalTopK,
      maxSemanticDistance: SEARCH_CONFIG.maxSemanticDistance,
      maxResults: SEARCH_CONFIG.maxLimit,
    });

    const results = matches.map((match) => {
      const { excerpt, highlights } = buildSearchExcerpt(
        match.content,
        request.query,
        normalizedQueryText,
      );
      return {
        chunkId: match.chunkId,
        documentId: match.documentId,
        documentTitle: match.documentTitle,
        documentFormat: match.documentFormat,
        ordinal: match.ordinal,
        sectionPath: match.sectionPath,
        pageNumber: match.pageNumber,
        pageEnd: match.pageEnd,
        chapterTitle: match.chapterTitle,
        matchType: match.matchType,
        excerpt,
        highlights: [...highlights],
        content: match.content,
      };
    });

    return searchSpaceResponseSchema.parse({
      queryModeUsed,
      degradedToExact,
      indexedDocumentCount,
      processingDocumentCount,
      totalReturned: results.length,
      results,
    });
  }
}
