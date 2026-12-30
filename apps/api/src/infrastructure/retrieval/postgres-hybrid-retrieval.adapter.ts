/**
 * WHY LITERAL embedding_model SQL BRANCHES + SET LOCAL hnsw.iterative_scan:
 * 1. document_chunk_embeddings has two partial HNSW indexes partitioned on
 *    embedding_model = 'text-embedding-3-small' vs 'gemini-embedding-001'. PostgreSQL's
 *    planner only matches a partial index when the WHERE clause contains the matching
 *    literal constant, not a bound $1 parameter.
 * 2. Filtered HNSW queries (owner_user_id + knowledge_space_id + status = 'indexed') can
 *    return fewer than top-K hits without iterative scan; running SET LOCAL
 *    hnsw.iterative_scan = relaxed_order inside a read transaction keeps recall high without
 *    leaking session settings across pooled connections.
 * 3. Bilingual FTS combines Arabic normalized_content and English raw content via
 *    websearch_to_tsquery, falling back to a sanitized OR tsquery when strict AND returns 0
 *    hits so conversational questions still match relevant terms.
 */
import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { RAG_CONFIG, type SearchMatchType, type SupportedSourceFormat } from '@ai-companion/shared';
import { DatabaseService } from '../database/database.service.js';
import type {
  HybridRetrievalQuery,
  RetrievedChunkMatch,
  VectorRetrievalPort,
} from '../ports/index.js';

export interface SemanticHitRow {
  readonly chunkId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly documentFormat?: SupportedSourceFormat;
  readonly ordinal: number;
  readonly content: string;
  readonly pageNumber: number | null;
  readonly pageEnd?: number | null;
  readonly chapterTitle?: string | null;
  readonly sectionPath: string | null;
  readonly semanticDistance: number;
}

export interface LexicalHitRow {
  readonly chunkId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly documentFormat?: SupportedSourceFormat;
  readonly ordinal: number;
  readonly content: string;
  readonly pageNumber: number | null;
  readonly pageEnd?: number | null;
  readonly chapterTitle?: string | null;
  readonly sectionPath: string | null;
  readonly lexicalScore: number;
}

/**
 * Builds a safe Postgres OR-joined tsquery string from user text by stripping all
 * tsquery operators and punctuation. When scriptFilter is provided ('arabic' or 'latin'),
 * only tokens of that script are included so English stopwords (the, in, of) never match
 * PostgreSQL's 'arabic' tsvector dictionary and vice versa.
 */
export function buildSanitizedOrTsQuery(text: string, scriptFilter?: 'arabic' | 'latin'): string {
  const tokens = text
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => {
      if (token.length < 2) {
        return false;
      }
      if (scriptFilter === 'arabic') {
        return /[\u0600-\u06FF]/.test(token);
      }
      if (scriptFilter === 'latin') {
        return /^[A-Za-z0-9]+$/.test(token);
      }
      return true;
    });

  const unique = Array.from(new Set(tokens)).slice(0, 24);
  return unique.join(' | ');
}

/**
 * Pure Reciprocal Rank Fusion (1 / (rrfK + rank)) with deterministic tie breaking:
 * fusedRrfScore DESC, semanticDistance ASC NULLS LAST, lexicalRank ASC NULLS LAST, chunkId ASC.
 */
export function fuseHybridRetrievalResults(
  semanticHits: readonly SemanticHitRow[],
  lexicalHits: readonly LexicalHitRow[],
  limit: number,
  rrfK: number = RAG_CONFIG.rrfK,
): RetrievedChunkMatch[] {
  const byChunkId = new Map<
    string,
    {
      chunkId: string;
      documentId: string;
      documentTitle: string;
      documentFormat: SupportedSourceFormat;
      ordinal: number;
      content: string;
      pageNumber: number | null;
      pageEnd: number | null;
      chapterTitle: string | null;
      sectionPath: string | null;
      semanticDistance: number | null;
      semanticRank: number | null;
      lexicalRank: number | null;
      fusedRrfScore: number;
    }
  >();

  semanticHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const score = 1 / (rrfK + rank);
    byChunkId.set(hit.chunkId, {
      chunkId: hit.chunkId,
      documentId: hit.documentId,
      documentTitle: hit.documentTitle,
      documentFormat: hit.documentFormat ?? 'txt',
      ordinal: hit.ordinal,
      content: hit.content,
      pageNumber: hit.pageNumber,
      pageEnd: hit.pageEnd ?? null,
      chapterTitle: hit.chapterTitle ?? null,
      sectionPath: hit.sectionPath,
      semanticDistance: hit.semanticDistance,
      semanticRank: rank,
      lexicalRank: null,
      fusedRrfScore: score,
    });
  });

  lexicalHits.forEach((hit, idx) => {
    const rank = idx + 1;
    const score = 1 / (rrfK + rank);
    const existing = byChunkId.get(hit.chunkId);
    if (existing) {
      existing.lexicalRank = rank;
      existing.fusedRrfScore += score;
    } else {
      byChunkId.set(hit.chunkId, {
        chunkId: hit.chunkId,
        documentId: hit.documentId,
        documentTitle: hit.documentTitle,
        documentFormat: hit.documentFormat ?? 'txt',
        ordinal: hit.ordinal,
        content: hit.content,
        pageNumber: hit.pageNumber,
        pageEnd: hit.pageEnd ?? null,
        chapterTitle: hit.chapterTitle ?? null,
        sectionPath: hit.sectionPath,
        semanticDistance: null,
        semanticRank: null,
        lexicalRank: rank,
        fusedRrfScore: score,
      });
    }
  });

  const sorted = Array.from(byChunkId.values()).sort((a, b) => {
    if (b.fusedRrfScore !== a.fusedRrfScore) {
      return b.fusedRrfScore - a.fusedRrfScore;
    }
    const distA = a.semanticDistance ?? Number.POSITIVE_INFINITY;
    const distB = b.semanticDistance ?? Number.POSITIVE_INFINITY;
    if (distA !== distB) {
      return distA - distB;
    }
    const lexA = a.lexicalRank ?? Number.POSITIVE_INFINITY;
    const lexB = b.lexicalRank ?? Number.POSITIVE_INFINITY;
    if (lexA !== lexB) {
      return lexA - lexB;
    }
    return a.chunkId.localeCompare(b.chunkId);
  });

  return sorted.slice(0, limit).map((item) => {
    const matchType: SearchMatchType =
      item.semanticRank !== null && item.lexicalRank !== null
        ? 'both'
        : item.semanticRank !== null
          ? 'semantic'
          : 'exact';

    return {
      chunkId: item.chunkId,
      documentId: item.documentId,
      documentTitle: item.documentTitle,
      documentFormat: item.documentFormat,
      ordinal: item.ordinal,
      content: item.content,
      pageNumber: item.pageNumber,
      pageEnd: item.pageEnd,
      chapterTitle: item.chapterTitle,
      sectionPath: item.sectionPath,
      matchType,
      fusedRrfScore: item.fusedRrfScore,
      semanticDistance: item.semanticDistance,
      lexicalRank: item.lexicalRank,
    };
  });
}

interface RawSemanticRow {
  chunk_id: string;
  document_id: string;
  document_title: string;
  document_format: SupportedSourceFormat;
  ordinal: number;
  content: string;
  page_number: number | null;
  page_end: number | null;
  chapter_title: string | null;
  section_path: string | null;
  semantic_distance: number | string;
}

interface RawLexicalRow {
  chunk_id: string;
  document_id: string;
  document_title: string;
  document_format: SupportedSourceFormat;
  ordinal: number;
  content: string;
  page_number: number | null;
  page_end: number | null;
  chapter_title: string | null;
  section_path: string | null;
  lexical_score: number | string;
}

@Injectable()
export class PostgresHybridRetrievalAdapter implements VectorRetrievalPort {
  constructor(private readonly dbService: DatabaseService) {}

  async searchHybrid(query: HybridRetrievalQuery): Promise<readonly RetrievedChunkMatch[]> {
    const mode = query.mode ?? 'hybrid';
    const semanticTopK = query.semanticTopK ?? RAG_CONFIG.semanticTopK;
    const lexicalTopK = query.lexicalTopK ?? RAG_CONFIG.lexicalTopK;
    const effectiveLimit = Math.min(query.limit, query.maxResults ?? RAG_CONFIG.maxContextChunks);

    const docFilter =
      query.documentIdsFilter && query.documentIdsFilter.length > 0
        ? Array.from(new Set(query.documentIdsFilter))
        : null;
    const docFilterSql = docFilter
      ? sql`AND d.id IN (${sql.join(
          docFilter.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql``;

    const formatFilter =
      query.formatsFilter && query.formatsFilter.length > 0
        ? Array.from(new Set(query.formatsFilter))
        : null;
    const formatFilterSql = formatFilter
      ? sql`AND d.format IN (${sql.join(
          formatFilter.map((fmt) => sql`${fmt}`),
          sql`, `,
        )})`
      : sql``;

    return this.dbService.getDb().transaction(async (tx) => {
      let semanticRows: SemanticHitRow[] = [];

      if (mode === 'hybrid') {
        if (!query.queryVector1536 || query.queryVector1536.length === 0) {
          throw new Error('queryVector1536 is required when retrieval mode is hybrid');
        }
        const vectorLiteral = `[${query.queryVector1536.join(',')}]`;

        await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);

        // Literal embedding_model branch guarantees PostgreSQL matches the partial HNSW index.
        const semanticResult =
          query.embeddingModel === 'text-embedding-3-small'
            ? await tx.execute(sql`
                SELECT
                  dc.id AS chunk_id,
                  dc.document_id AS document_id,
                  COALESCE(d.title, d.original_filename) AS document_title,
                  d.format AS document_format,
                  dc.ordinal AS ordinal,
                  dc.content AS content,
                  dc.page_number AS page_number,
                  CASE WHEN (dc.metadata->>'pageEnd') ~ '^[0-9]+$' THEN (dc.metadata->>'pageEnd')::integer ELSE NULL END AS page_end,
                  NULLIF(dc.metadata->>'chapterTitle', '') AS chapter_title,
                  dc.section_path AS section_path,
                  (dce.embedding <=> ${vectorLiteral}::vector)::double precision AS semantic_distance
                FROM document_chunk_embeddings dce
                INNER JOIN document_chunks dc
                  ON dc.id = dce.chunk_id AND dc.owner_user_id = dce.owner_user_id
                INNER JOIN documents d
                  ON d.id = dc.document_id AND d.owner_user_id = dc.owner_user_id
                WHERE dce.embedding_model = 'text-embedding-3-small'
                  AND dce.owner_user_id = ${query.ownerUserId}
                  AND dce.knowledge_space_id = ${query.knowledgeSpaceId}::uuid
                  AND d.status = 'indexed'
                  ${docFilterSql}
                  ${formatFilterSql}
                ORDER BY dce.embedding <=> ${vectorLiteral}::vector ASC, dc.id ASC
                LIMIT ${semanticTopK}
              `)
            : await tx.execute(sql`
                SELECT
                  dc.id AS chunk_id,
                  dc.document_id AS document_id,
                  COALESCE(d.title, d.original_filename) AS document_title,
                  d.format AS document_format,
                  dc.ordinal AS ordinal,
                  dc.content AS content,
                  dc.page_number AS page_number,
                  CASE WHEN (dc.metadata->>'pageEnd') ~ '^[0-9]+$' THEN (dc.metadata->>'pageEnd')::integer ELSE NULL END AS page_end,
                  NULLIF(dc.metadata->>'chapterTitle', '') AS chapter_title,
                  dc.section_path AS section_path,
                  (dce.embedding <=> ${vectorLiteral}::vector)::double precision AS semantic_distance
                FROM document_chunk_embeddings dce
                INNER JOIN document_chunks dc
                  ON dc.id = dce.chunk_id AND dc.owner_user_id = dce.owner_user_id
                INNER JOIN documents d
                  ON d.id = dc.document_id AND d.owner_user_id = dc.owner_user_id
                WHERE dce.embedding_model = 'gemini-embedding-001'
                  AND dce.owner_user_id = ${query.ownerUserId}
                  AND dce.knowledge_space_id = ${query.knowledgeSpaceId}::uuid
                  AND d.status = 'indexed'
                  ${docFilterSql}
                  ${formatFilterSql}
                ORDER BY dce.embedding <=> ${vectorLiteral}::vector ASC, dc.id ASC
                LIMIT ${semanticTopK}
              `);

        // WHY POST-FILTER maxSemanticDistance AFTER HNSW LIMIT:
        // Adding a cosine distance predicate inside WHERE can cause PostgreSQL's planner to
        // abandon the partial HNSW index in favor of a sequential scan. Filtering the sorted
        // top-K HNSW rows in memory is O(K), mathematically identical, and keeps HNSW fast.
        const maxDist = query.maxSemanticDistance;
        semanticRows = (semanticResult.rows as unknown as RawSemanticRow[])
          .map((row) => ({
            chunkId: row.chunk_id,
            documentId: row.document_id,
            documentTitle: row.document_title,
            documentFormat: row.document_format,
            ordinal: Number(row.ordinal),
            content: row.content,
            pageNumber: row.page_number === null ? null : Number(row.page_number),
            pageEnd: row.page_end === null ? null : Number(row.page_end),
            chapterTitle: row.chapter_title ?? null,
            sectionPath: row.section_path,
            semanticDistance: Number(row.semantic_distance),
          }))
          .filter((row) => maxDist === undefined || row.semanticDistance <= maxDist);
      }

      // Strict bilingual websearch_to_tsquery first (AND + quoted phrase semantics).
      const strictLexicalResult = await tx.execute(sql`
        WITH q AS (
          SELECT (
            websearch_to_tsquery('arabic', ${query.normalizedQueryText}) ||
            websearch_to_tsquery('english', ${query.rawQueryText})
          ) AS tsq
        )
        SELECT
          dc.id AS chunk_id,
          dc.document_id AS document_id,
          COALESCE(d.title, d.original_filename) AS document_title,
          d.format AS document_format,
          dc.ordinal AS ordinal,
          dc.content AS content,
          dc.page_number AS page_number,
          CASE WHEN (dc.metadata->>'pageEnd') ~ '^[0-9]+$' THEN (dc.metadata->>'pageEnd')::integer ELSE NULL END AS page_end,
          NULLIF(dc.metadata->>'chapterTitle', '') AS chapter_title,
          dc.section_path AS section_path,
          ts_rank_cd(dc.search_vector, q.tsq)::double precision AS lexical_score
        FROM document_chunks dc
        INNER JOIN documents d
          ON d.id = dc.document_id AND d.owner_user_id = dc.owner_user_id
        CROSS JOIN q
        WHERE dc.owner_user_id = ${query.ownerUserId}
          AND dc.knowledge_space_id = ${query.knowledgeSpaceId}::uuid
          AND d.status = 'indexed'
          ${docFilterSql}
          ${formatFilterSql}
          AND q.tsq <> ''::tsquery
          AND dc.search_vector @@ q.tsq
        ORDER BY lexical_score DESC, dc.id ASC
        LIMIT ${lexicalTopK}
      `);

      let rawLexicalRows = strictLexicalResult.rows as unknown as RawLexicalRow[];

      // Fallback to script-separated sanitized OR tsquery only when strict AND returns zero hits
      // AND the user did not supply a double-quoted exact phrase.
      if (rawLexicalRows.length === 0 && !query.rawQueryText.includes('"')) {
        const orNorm = buildSanitizedOrTsQuery(query.normalizedQueryText, 'arabic');
        const orRaw = buildSanitizedOrTsQuery(query.rawQueryText, 'latin');
        if (orNorm.length > 0 || orRaw.length > 0) {
          const fallbackResult = await tx.execute(sql`
            WITH q AS (
              SELECT (
                CASE WHEN ${orNorm} <> '' THEN to_tsquery('arabic', ${orNorm}) ELSE ''::tsquery END ||
                CASE WHEN ${orRaw} <> '' THEN to_tsquery('english', ${orRaw}) ELSE ''::tsquery END
              ) AS tsq
            )
            SELECT
              dc.id AS chunk_id,
              dc.document_id AS document_id,
              COALESCE(d.title, d.original_filename) AS document_title,
              d.format AS document_format,
              dc.ordinal AS ordinal,
              dc.content AS content,
              dc.page_number AS page_number,
              CASE WHEN (dc.metadata->>'pageEnd') ~ '^[0-9]+$' THEN (dc.metadata->>'pageEnd')::integer ELSE NULL END AS page_end,
              NULLIF(dc.metadata->>'chapterTitle', '') AS chapter_title,
              dc.section_path AS section_path,
              ts_rank_cd(dc.search_vector, q.tsq)::double precision AS lexical_score
            FROM document_chunks dc
            INNER JOIN documents d
              ON d.id = dc.document_id AND d.owner_user_id = dc.owner_user_id
            CROSS JOIN q
            WHERE dc.owner_user_id = ${query.ownerUserId}
              AND dc.knowledge_space_id = ${query.knowledgeSpaceId}::uuid
              AND d.status = 'indexed'
              ${docFilterSql}
              ${formatFilterSql}
              AND q.tsq <> ''::tsquery
              AND dc.search_vector @@ q.tsq
            ORDER BY lexical_score DESC, dc.id ASC
            LIMIT ${lexicalTopK}
          `);
          rawLexicalRows = fallbackResult.rows as unknown as RawLexicalRow[];
        }
      }

      const lexicalRows: LexicalHitRow[] = rawLexicalRows.map((row) => ({
        chunkId: row.chunk_id,
        documentId: row.document_id,
        documentTitle: row.document_title,
        documentFormat: row.document_format,
        ordinal: Number(row.ordinal),
        content: row.content,
        pageNumber: row.page_number === null ? null : Number(row.page_number),
        pageEnd: row.page_end === null ? null : Number(row.page_end),
        chapterTitle: row.chapter_title ?? null,
        sectionPath: row.section_path,
        lexicalScore: Number(row.lexical_score),
      }));

      return fuseHybridRetrievalResults(semanticRows, lexicalRows, effectiveLimit, RAG_CONFIG.rrfK);
    });
  }
}
