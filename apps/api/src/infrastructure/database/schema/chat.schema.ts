/**
 * WHY CONVERSATIONS, MESSAGES, AND CITATIONS ENFORCE COMPOSITE TENANT FOREIGN KEYS:
 * 1. Composite foreign keys ((knowledge_space_id, owner_user_id), (conversation_id,
 *    owner_user_id), (assistant_message_id, owner_user_id), (chunk_id, owner_user_id))
 *    prevent cross-tenant message or citation attachment at the database layer.
 * 2. messages indexes (conversation_id, created_at DESC, id DESC) so cursor pagination
 *    stays deterministic even when two messages share the exact same microsecond timestamp.
 * 3. message_citations links to immutable document_chunks (not document_chunk_embeddings)
 *    so switching a space's embedding model never breaks historical citations.
 */
import { desc, sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { documentChunks, documents } from './documents.schema.js';
import { knowledgeSpaces } from './spaces.schema.js';

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    title: text('title').notNull(),
    // WHY title_is_auto:
    // Distinguishes user-supplied titles from the default 'New chat' placeholder so the
    // first user message overwrites only auto-generated titles once (code-point safe 80 chars).
    titleIsAuto: boolean('title_is_auto').notNull().default(true),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    deletingAt: timestamp('deleting_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [knowledgeSpaces.id, knowledgeSpaces.ownerUserId],
      name: 'conversations_space_owner_fk',
    }).onDelete('restrict'),
    unique('conversations_id_owner_uq').on(table.id, table.ownerUserId),
    index('conversations_owner_space_updated_idx').on(
      table.ownerUserId,
      table.knowledgeSpaceId,
      desc(table.updatedAt),
    ),
  ],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    conversationId: uuid('conversation_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    role: text('role').notNull(),
    content: text('content').notNull(),
    status: text('status').notNull().default('completed'),
    generationId: uuid('generation_id').unique(),
    modelProvider: text('model_provider'),
    modelName: text('model_name'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    latencyMs: integer('latency_ms'),
    failureCode: text('failure_code'),
    promptVersion: text('prompt_version'),
    groundingStatus: text('grounding_status'),
    clientRequestId: uuid('client_request_id'),
    // WHY reply_to_message_id:
    // Explicitly pairs each assistant reply with its originating user message so failed or
    // cancelled turns are cleanly excluded when assembling prior conversation history.
    replyToMessageId: uuid('reply_to_message_id'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.conversationId, table.ownerUserId],
      foreignColumns: [conversations.id, conversations.ownerUserId],
      name: 'messages_conversation_owner_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.replyToMessageId, table.ownerUserId],
      foreignColumns: [table.id, table.ownerUserId],
      name: 'messages_reply_to_owner_fk',
    }).onDelete('set null'),
    check('messages_role_chk', sql`${table.role} IN ('user', 'assistant')`),
    check(
      'messages_status_chk',
      sql`${table.status} IN ('pending', 'streaming', 'completed', 'failed', 'cancelled')`,
    ),
    check(
      'messages_failure_code_chk',
      sql`${table.failureCode} IS NULL OR ${table.failureCode} IN ('PROVIDER_UNAVAILABLE', 'GENERATION_TIMEOUT', 'RATE_LIMITED', 'INTERNAL_ERROR', 'BYOK_KEY_REQUIRED', 'INVALID_API_KEY', 'CONTENT_FILTERED', 'EMBEDDING_MODEL_MISMATCH', 'QUOTA_EXHAUSTED')`,
    ),
    check(
      'messages_grounding_status_chk',
      sql`${table.groundingStatus} IS NULL OR ${table.groundingStatus} IN ('grounded', 'insufficient_evidence')`,
    ),
    check(
      'messages_input_tokens_chk',
      sql`${table.inputTokens} IS NULL OR ${table.inputTokens} >= 0`,
    ),
    check(
      'messages_output_tokens_chk',
      sql`${table.outputTokens} IS NULL OR ${table.outputTokens} >= 0`,
    ),
    check('messages_latency_ms_chk', sql`${table.latencyMs} IS NULL OR ${table.latencyMs} >= 0`),
    unique('messages_id_owner_uq').on(table.id, table.ownerUserId),
    uniqueIndex('messages_owner_client_request_uidx')
      .on(table.ownerUserId, table.clientRequestId)
      .where(sql`${table.clientRequestId} IS NOT NULL`),
    uniqueIndex('messages_reply_to_uidx')
      .on(table.replyToMessageId)
      .where(sql`${table.replyToMessageId} IS NOT NULL`),
    index('messages_conversation_created_id_idx').on(
      table.conversationId,
      desc(table.createdAt),
      desc(table.id),
    ),
    index('messages_owner_created_idx').on(table.ownerUserId, desc(table.createdAt)),
  ],
);

export const messageCitations = pgTable(
  'message_citations',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id').notNull(),
    assistantMessageId: uuid('assistant_message_id').notNull(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    chunkId: uuid('chunk_id').notNull(),
    rank: smallint('rank').notNull(),
    quoteStart: integer('quote_start'),
    quoteEnd: integer('quote_end'),
    relevanceScore: real('relevance_score'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.assistantMessageId, table.ownerUserId],
      foreignColumns: [messages.id, messages.ownerUserId],
      name: 'message_citations_message_owner_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.chunkId, table.ownerUserId],
      foreignColumns: [documentChunks.id, documentChunks.ownerUserId],
      name: 'message_citations_chunk_owner_fk',
    }).onDelete('cascade'),
    check('message_citations_rank_chk', sql`${table.rank} >= 1`),
    check(
      'message_citations_quote_start_chk',
      sql`${table.quoteStart} IS NULL OR ${table.quoteStart} >= 0`,
    ),
    check(
      'message_citations_quote_end_chk',
      sql`${table.quoteEnd} IS NULL OR (${table.quoteStart} IS NOT NULL AND ${table.quoteEnd} >= ${table.quoteStart})`,
    ),
    unique('message_citations_message_rank_uq').on(table.assistantMessageId, table.rank),
    index('message_citations_owner_message_idx').on(table.ownerUserId, table.assistantMessageId),
  ],
);
