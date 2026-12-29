/**
 * WHY ACTIVE MEMORY TABLES PRESERVE USER NOTES ON DOCUMENT DELETE:
 * 1. takeaways and takeaway_citations cascade when their source document is deleted
 *    because distilled chapter summaries are derived directly from that document.
 * 2. saved_items and flashcards use ON DELETE SET NULL on source document/chunk/takeaway
 *    links so a user's personal bookmarks, study notes, and FSRS review history survive
 *    even if they later remove the underlying book to free storage quota.
 * 3. flashcards indexes (owner_user_id, suspended_at, due_at) so daily review queues fetch
 *    active due cards (WHERE suspended_at IS NULL AND due_at <= now()) in one index scan.
 */
import { desc, sql } from 'drizzle-orm';
import {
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
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.schema.js';
import { messages } from './chat.schema.js';
import { documentChunks, documents } from './documents.schema.js';
import { knowledgeSpaces } from './spaces.schema.js';

export const takeaways = pgTable(
  'takeaways',
  {
    id: uuid('id').primaryKey(),
    documentId: uuid('document_id').notNull(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    title: text('title').notNull(),
    chapterOrTopic: text('chapter_or_topic'),
    summaryMarkdown: text('summary_markdown').notNull(),
    language: text('language').notNull(),
    modelProvider: text('model_provider').notNull(),
    modelName: text('model_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.documentId, table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [documents.id, documents.knowledgeSpaceId, documents.ownerUserId],
      name: 'takeaways_doc_space_owner_fk',
    }).onDelete('cascade'),
    check('takeaways_language_chk', sql`${table.language} IN ('en', 'ar')`),
    unique('takeaways_id_owner_uq').on(table.id, table.ownerUserId),
    index('takeaways_owner_space_doc_idx').on(
      table.ownerUserId,
      table.knowledgeSpaceId,
      table.documentId,
    ),
  ],
);

export const takeawayCitations = pgTable(
  'takeaway_citations',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id').notNull(),
    takeawayId: uuid('takeaway_id').notNull(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    chunkId: uuid('chunk_id').notNull(),
    rank: smallint('rank').notNull(),
    quoteStart: integer('quote_start'),
    quoteEnd: integer('quote_end'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.takeawayId, table.ownerUserId],
      foreignColumns: [takeaways.id, takeaways.ownerUserId],
      name: 'takeaway_citations_takeaway_owner_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.chunkId, table.ownerUserId],
      foreignColumns: [documentChunks.id, documentChunks.ownerUserId],
      name: 'takeaway_citations_chunk_owner_fk',
    }).onDelete('cascade'),
    check('takeaway_citations_rank_chk', sql`${table.rank} >= 1`),
    check(
      'takeaway_citations_quote_start_chk',
      sql`${table.quoteStart} IS NULL OR ${table.quoteStart} >= 0`,
    ),
    check(
      'takeaway_citations_quote_end_chk',
      sql`${table.quoteEnd} IS NULL OR (${table.quoteStart} IS NOT NULL AND ${table.quoteEnd} >= ${table.quoteStart})`,
    ),
    unique('takeaway_citations_takeaway_rank_uq').on(table.takeawayId, table.rank),
    index('takeaway_citations_owner_takeaway_idx').on(table.ownerUserId, table.takeawayId),
  ],
);

export const savedItems = pgTable(
  'saved_items',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    knowledgeSpaceId: uuid('knowledge_space_id'),
    sourceMessageId: uuid('source_message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    sourceTakeawayId: uuid('source_takeaway_id').references(() => takeaways.id, {
      onDelete: 'set null',
    }),
    sourceDocumentId: uuid('source_document_id').references(() => documents.id, {
      onDelete: 'set null',
    }),
    sourceChunkId: uuid('source_chunk_id').references(() => documentChunks.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    excerptMarkdown: text('excerpt_markdown').notNull(),
    userNote: text('user_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [knowledgeSpaces.id, knowledgeSpaces.ownerUserId],
      name: 'saved_items_space_owner_fk',
    }).onDelete('restrict'),
    index('saved_items_owner_created_id_idx').on(
      table.ownerUserId,
      desc(table.createdAt),
      desc(table.id),
    ),
  ],
);

export const flashcards = pgTable(
  'flashcards',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id').notNull(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    sourceDocumentId: uuid('source_document_id').references(() => documents.id, {
      onDelete: 'set null',
    }),
    sourceChunkId: uuid('source_chunk_id').references(() => documentChunks.id, {
      onDelete: 'set null',
    }),
    sourceTakeawayId: uuid('source_takeaway_id').references(() => takeaways.id, {
      onDelete: 'set null',
    }),
    sourceSavedItemId: uuid('source_saved_item_id').references(() => savedItems.id, {
      onDelete: 'set null',
    }),
    frontPrompt: text('front_prompt').notNull(),
    backAnswer: text('back_answer').notNull(),
    fsrsState: text('fsrs_state').notNull().default('new'),
    stability: real('stability').notNull().default(0),
    difficulty: real('difficulty').notNull().default(0),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull().defaultNow(),
    lastReviewedAt: timestamp('last_reviewed_at', { withTimezone: true }),
    reps: integer('reps').notNull().default(0),
    lapses: integer('lapses').notNull().default(0),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [knowledgeSpaces.id, knowledgeSpaces.ownerUserId],
      name: 'flashcards_space_owner_fk',
    }).onDelete('restrict'),
    check(
      'flashcards_fsrs_state_chk',
      sql`${table.fsrsState} IN ('new', 'learning', 'review', 'relearning')`,
    ),
    check('flashcards_stability_chk', sql`${table.stability} >= 0`),
    check('flashcards_difficulty_chk', sql`${table.difficulty} >= 0`),
    check('flashcards_reps_chk', sql`${table.reps} >= 0`),
    check('flashcards_lapses_chk', sql`${table.lapses} >= 0`),
    unique('flashcards_id_owner_uq').on(table.id, table.ownerUserId),
    index('flashcards_owner_suspended_due_idx').on(
      table.ownerUserId,
      table.suspendedAt,
      table.dueAt,
    ),
  ],
);

export const flashcardReviews = pgTable(
  'flashcard_reviews',
  {
    id: uuid('id').primaryKey(),
    flashcardId: uuid('flashcard_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    rating: smallint('rating').notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull().defaultNow(),
    elapsedDays: real('elapsed_days').notNull(),
    scheduledDays: real('scheduled_days').notNull(),
    previousState: text('previous_state').notNull(),
    nextState: text('next_state').notNull(),
    durationMs: integer('duration_ms'),
  },
  (table) => [
    foreignKey({
      columns: [table.flashcardId, table.ownerUserId],
      foreignColumns: [flashcards.id, flashcards.ownerUserId],
      name: 'flashcard_reviews_flashcard_owner_fk',
    }).onDelete('cascade'),
    check('flashcard_reviews_rating_chk', sql`${table.rating} BETWEEN 1 AND 4`),
    check('flashcard_reviews_elapsed_days_chk', sql`${table.elapsedDays} >= 0`),
    check('flashcard_reviews_scheduled_days_chk', sql`${table.scheduledDays} >= 0`),
    check(
      'flashcard_reviews_previous_state_chk',
      sql`${table.previousState} IN ('new', 'learning', 'review', 'relearning')`,
    ),
    check(
      'flashcard_reviews_next_state_chk',
      sql`${table.nextState} IN ('new', 'learning', 'review', 'relearning')`,
    ),
    check(
      'flashcard_reviews_duration_ms_chk',
      sql`${table.durationMs} IS NULL OR ${table.durationMs} >= 0`,
    ),
    index('flashcard_reviews_owner_card_reviewed_idx').on(
      table.ownerUserId,
      table.flashcardId,
      desc(table.reviewedAt),
    ),
  ],
);
