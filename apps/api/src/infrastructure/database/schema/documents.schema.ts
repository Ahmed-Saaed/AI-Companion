/**
 * WHY document_chunks AND document_chunk_embeddings ARE SEPARATED:
 * Reindexing a space from OpenAI to Gemini (or vice versa) writes new 1536-dim vectors
 * into document_chunk_embeddings alongside the old ones without deleting immutable
 * document_chunks rows, so every historical message_citations and takeaway_citations
 * reference stays intact. Once all documents finish embedding, knowledge_spaces flips
 * embedding_model atomically and deletes old model embeddings.
 */
import { desc, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { knowledgeSpaces } from './spaces.schema.js';

export const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    originalFilename: text('original_filename').notNull(),
    normalizedFilename: text('normalized_filename').notNull(),
    title: text('title'),
    author: text('author'),
    format: text('format').notNull(),
    mimeType: text('mime_type').notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    objectStorageKey: text('object_storage_key').notNull().unique(),
    contentHash: text('content_hash').notNull(),
    status: text('status').notNull().default('uploaded'),
    pageCount: integer('page_count'),
    chapterCount: integer('chapter_count'),
    // WHY storage_accounted BOOLEAN:
    // Authoritative flag tracking whether quota_balances.storage_bytes_used currently
    // includes this document's byte_size. Invalid-file worker rejections flip it to false
    // and decrement quota immediately while DELETE checks RETURNING storage_accounted so
    // a subsequent user delete never double-decrements storage.
    storageAccounted: boolean('storage_accounted').notNull().default(false),
    language: text('language'),
    failureCode: text('failure_code'),
    indexedAt: timestamp('indexed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [knowledgeSpaces.id, knowledgeSpaces.ownerUserId],
      name: 'documents_space_owner_fk',
    }).onDelete('restrict'),
    check('documents_format_chk', sql`${table.format} IN ('txt', 'md', 'pdf', 'epub')`),
    check('documents_byte_size_chk', sql`${table.byteSize} > 0 AND ${table.byteSize} <= 52428800`),
    check(
      'documents_status_chk',
      sql`${table.status} IN ('uploaded', 'queued', 'extracting', 'chunking', 'embedding', 'indexed', 'failed', 'deleting', 'deleted')`,
    ),
    check(
      'documents_page_count_chk',
      sql`${table.pageCount} IS NULL OR (${table.pageCount} BETWEEN 1 AND 800)`,
    ),
    check(
      'documents_chapter_count_chk',
      sql`${table.chapterCount} IS NULL OR ${table.chapterCount} >= 1`,
    ),
    check(
      'documents_language_chk',
      sql`${table.language} IS NULL OR ${table.language} IN ('en', 'ar', 'mixed')`,
    ),
    unique('documents_id_space_owner_uq').on(table.id, table.knowledgeSpaceId, table.ownerUserId),
    index('documents_owner_space_status_created_idx').on(
      table.ownerUserId,
      table.knowledgeSpaceId,
      table.status,
      desc(table.createdAt),
    ),
    // WHY NON-UNIQUE (knowledge_space_id, content_hash):
    // Detects duplicate uploads quickly so the UI can warn the user, without silently
    // merging files or blocking intentional second copies in the same space.
    index('documents_space_content_hash_idx').on(table.knowledgeSpaceId, table.contentHash),
  ],
);

export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').primaryKey(),
    documentId: uuid('document_id').notNull(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    content: text('content').notNull(),
    normalizedContent: text('normalized_content').notNull(),
    // WHY STORED BILINGUAL search_vector:
    // Weight A indexes diacritic-stripped Arabic normalized_content (from normalizeArabicSearchText)
    // and weight B indexes raw English content so a single GIN index serves hybrid RRF search
    // across both languages with zero runtime tokenization overhead.
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      sql`setweight(to_tsvector('arabic', normalized_content), 'A') || setweight(to_tsvector('english', content), 'B')`,
    ),
    tokenCount: integer('token_count').notNull(),
    pageNumber: integer('page_number'),
    sectionPath: text('section_path'),
    charStart: integer('char_start'),
    charEnd: integer('char_end'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.documentId, table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [documents.id, documents.knowledgeSpaceId, documents.ownerUserId],
      name: 'document_chunks_doc_space_owner_fk',
    }).onDelete('cascade'),
    check('document_chunks_ordinal_chk', sql`${table.ordinal} >= 0`),
    check('document_chunks_token_count_chk', sql`${table.tokenCount} >= 0`),
    check(
      'document_chunks_page_number_chk',
      sql`${table.pageNumber} IS NULL OR ${table.pageNumber} >= 1`,
    ),
    check(
      'document_chunks_char_start_chk',
      sql`${table.charStart} IS NULL OR ${table.charStart} >= 0`,
    ),
    check(
      'document_chunks_char_end_chk',
      sql`${table.charEnd} IS NULL OR (${table.charStart} IS NOT NULL AND ${table.charEnd} >= ${table.charStart})`,
    ),
    unique('document_chunks_doc_ordinal_uq').on(table.documentId, table.ordinal),
    unique('document_chunks_id_owner_uq').on(table.id, table.ownerUserId),
    index('document_chunks_search_vector_gin_idx').using('gin', table.searchVector),
    index('document_chunks_owner_space_doc_idx').on(
      table.ownerUserId,
      table.knowledgeSpaceId,
      table.documentId,
    ),
  ],
);

export const documentChunkEmbeddings = pgTable(
  'document_chunk_embeddings',
  {
    id: uuid('id').primaryKey(),
    chunkId: uuid('chunk_id').notNull(),
    documentId: uuid('document_id').notNull(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    embeddingProvider: text('embedding_provider').notNull(),
    embeddingModel: text('embedding_model').notNull(),
    embedding: vector('embedding', { dimensions: 1536 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.chunkId, table.ownerUserId],
      foreignColumns: [documentChunks.id, documentChunks.ownerUserId],
      name: 'document_chunk_embeddings_chunk_owner_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.documentId, table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [documents.id, documents.knowledgeSpaceId, documents.ownerUserId],
      name: 'document_chunk_embeddings_doc_space_owner_fk',
    }).onDelete('cascade'),
    check(
      'document_chunk_embeddings_model_pair_chk',
      sql`(${table.embeddingProvider} = 'openai' AND ${table.embeddingModel} = 'text-embedding-3-small') OR (${table.embeddingProvider} = 'google-gemini' AND ${table.embeddingModel} = 'gemini-embedding-001')`,
    ),
    unique('document_chunk_embeddings_chunk_model_uq').on(table.chunkId, table.embeddingModel),
    index('document_chunk_embeddings_owner_space_model_idx').on(
      table.ownerUserId,
      table.knowledgeSpaceId,
      table.embeddingModel,
    ),
    // WHY PARTIAL HNSW INDEXES PER embedding_model:
    // Isolates OpenAI and Gemini vector spaces into dedicated cosine HNSW graphs (m=16,
    // ef_construction=64) so retrieval with literal embedding_model predicates and
    // SET LOCAL hnsw.iterative_scan = relaxed_order never wastes hops on incompatible vectors.
    index('document_chunk_embeddings_openai_hnsw_idx')
      .using('hnsw', table.embedding.op('vector_cosine_ops'))
      .with({ m: 16, ef_construction: 64 })
      .where(sql`${table.embeddingModel} = 'text-embedding-3-small'`),
    index('document_chunk_embeddings_gemini_hnsw_idx')
      .using('hnsw', table.embedding.op('vector_cosine_ops'))
      .with({ m: 16, ef_construction: 64 })
      .where(sql`${table.embeddingModel} = 'gemini-embedding-001'`),
  ],
);
