/**
 * WHY TRANSACTIONAL OUTBOX FENCING AND DETACHED deletion_jobs:
 * 1. outbox_jobs commits inside the same DB transaction as domain state changes so Redis
 *    outages never drop background work. Split partial indexes on pending(available_at)
 *    and leased(locked_until) keep FOR UPDATE SKIP LOCKED relay queries O(log N), while
 *    locked_by acts as a fencing token preventing stalled workers from overwriting a
 *    reclaimed lease.
 * 2. deletion_jobs intentionally omits a foreign key to user.id so the 24-hour purge
 *    audit trail (r2_purged_at, vectors_purged_at, cache_purged_at) survives final
 *    account deletion without causing an ON DELETE RESTRICT deadlock.
 */
import { desc, sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './auth.schema.js';
import { documents } from './documents.schema.js';

export const ingestionJobs = pgTable(
  'ingestion_jobs',
  {
    id: uuid('id').primaryKey(),
    documentId: uuid('document_id').notNull(),
    knowledgeSpaceId: uuid('knowledge_space_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    jobType: text('job_type').notNull().default('ingest'),
    status: text('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    progressPercent: smallint('progress_percent').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.documentId, table.knowledgeSpaceId, table.ownerUserId],
      foreignColumns: [documents.id, documents.knowledgeSpaceId, documents.ownerUserId],
      name: 'ingestion_jobs_doc_space_owner_fk',
    }).onDelete('cascade'),
    check('ingestion_jobs_job_type_chk', sql`${table.jobType} IN ('ingest', 'reindex')`),
    check(
      'ingestion_jobs_status_chk',
      sql`${table.status} IN ('queued', 'running', 'completed', 'failed', 'cancelled')`,
    ),
    check('ingestion_jobs_attempts_chk', sql`${table.attempts} >= 0`),
    check('ingestion_jobs_progress_percent_chk', sql`${table.progressPercent} BETWEEN 0 AND 100`),
    check('ingestion_jobs_progress_percent_chk', sql`${table.progressPercent} BETWEEN 0 AND 100`),
    index('ingestion_jobs_owner_created_idx').on(table.ownerUserId, desc(table.createdAt)),
    index('ingestion_jobs_doc_created_idx').on(table.documentId, desc(table.createdAt)),
  ],
);

export const outboxJobs = pgTable(
  'outbox_jobs',
  {
    id: uuid('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    topic: text('topic').notNull(),
    deduplicationJobId: text('deduplication_job_id').notNull().unique(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lastErrorCode: text('last_error_code'),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    lockedBy: text('locked_by'),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'outbox_jobs_topic_chk',
      sql`${table.topic} IN ('document.ingest', 'space.reindex', 'resource.hard-purge', 'notification.push')`,
    ),
    // WHY NO ':' IN deduplication_job_id:
    // BullMQ rejects custom jobId strings containing colons because Redis keys use ':' as
    // internal namespace separators.
    check('outbox_jobs_dedup_no_colon_chk', sql`position(':' in ${table.deduplicationJobId}) = 0`),
    check(
      'outbox_jobs_status_chk',
      sql`${table.status} IN ('pending', 'leased', 'published', 'failed')`,
    ),
    check('outbox_jobs_attempts_chk', sql`${table.attempts} >= 0`),
    check('outbox_jobs_max_attempts_chk', sql`${table.maxAttempts} >= 1`),
    index('outbox_jobs_owner_created_idx').on(table.ownerUserId, desc(table.createdAt)),
    index('outbox_jobs_pending_available_idx')
      .on(table.availableAt)
      .where(sql`${table.status} = 'pending'`),
    index('outbox_jobs_leased_locked_until_idx')
      .on(table.lockedUntil)
      .where(sql`${table.status} = 'leased'`),
  ],
);

export const deletionJobs = pgTable(
  'deletion_jobs',
  {
    id: uuid('id').primaryKey(),
    // Intentionally no FK to user.id so the 24-hour purge compliance audit record survives
    // final account deletion without triggering an ON DELETE RESTRICT deadlock.
    ownerUserId: text('owner_user_id').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    status: text('status').notNull().default('queued'),
    r2PurgedAt: timestamp('r2_purged_at', { withTimezone: true }),
    vectorsPurgedAt: timestamp('vectors_purged_at', { withTimezone: true }),
    cachePurgedAt: timestamp('cache_purged_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    deadlineAt: timestamp('deadline_at', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'deletion_jobs_target_type_chk',
      sql`${table.targetType} IN ('document', 'space', 'account')`,
    ),
    check(
      'deletion_jobs_status_chk',
      sql`${table.status} IN ('queued', 'running', 'completed', 'failed')`,
    ),
    check('deletion_jobs_attempts_chk', sql`${table.attempts} >= 0`),
    unique('deletion_jobs_target_uq').on(table.targetType, table.targetId),
    index('deletion_jobs_owner_created_idx').on(table.ownerUserId, desc(table.createdAt)),
    index('deletion_jobs_status_deadline_idx').on(table.status, table.deadlineAt),
  ],
);
