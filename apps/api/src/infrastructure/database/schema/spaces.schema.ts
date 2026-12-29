/**
 * WHY knowledge_spaces LOCKS (embedding_provider, embedding_model) AND UNIQUE (id, owner_user_id):
 * 1. Mixing OpenAI text-embedding-3-small and Google gemini-embedding-001 vectors inside one
 *    space produces nonsensical cosine similarities, so CHECK constraints enforce valid
 *    provider/model pairs for both active and in-flight reindex target columns.
 * 2. Exporting UNIQUE (id, owner_user_id) lets child tables (documents, conversations,
 *    saved_items, flashcards) declare composite foreign keys that make cross-tenant links
 *    impossible at the PostgreSQL layer.
 */
import { desc, sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { user } from './auth.schema.js';

export const knowledgeSpaces = pgTable(
  'knowledge_spaces',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description'),
    embeddingProvider: text('embedding_provider').notNull(),
    embeddingModel: text('embedding_model').notNull(),
    targetEmbeddingProvider: text('target_embedding_provider'),
    targetEmbeddingModel: text('target_embedding_model'),
    reindexStatus: text('reindex_status').notNull().default('idle'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    deletingAt: timestamp('deleting_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'knowledge_spaces_embedding_pair_chk',
      sql`(${table.embeddingProvider} = 'openai' AND ${table.embeddingModel} = 'text-embedding-3-small') OR (${table.embeddingProvider} = 'google-gemini' AND ${table.embeddingModel} = 'gemini-embedding-001')`,
    ),
    check(
      'knowledge_spaces_target_embedding_pair_chk',
      sql`(${table.targetEmbeddingProvider} IS NULL AND ${table.targetEmbeddingModel} IS NULL) OR (${table.targetEmbeddingProvider} = 'openai' AND ${table.targetEmbeddingModel} = 'text-embedding-3-small') OR (${table.targetEmbeddingProvider} = 'google-gemini' AND ${table.targetEmbeddingModel} = 'gemini-embedding-001')`,
    ),
    check(
      'knowledge_spaces_reindex_status_chk',
      sql`${table.reindexStatus} IN ('idle', 'reindexing', 'failed')`,
    ),
    unique('knowledge_spaces_id_owner_uq').on(table.id, table.ownerUserId),
    index('knowledge_spaces_owner_archived_created_idx').on(
      table.ownerUserId,
      table.archivedAt,
      desc(table.createdAt),
    ),
  ],
);
