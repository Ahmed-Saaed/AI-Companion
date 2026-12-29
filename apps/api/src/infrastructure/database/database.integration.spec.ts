/**
 * WHY THIS INTEGRATION SUITE RUNS AGAINST REAL POSTGRESQL 17 + PGVECTOR:
 * Composite tenant foreign keys, STORED bilingual tsvector columns, partial HNSW vector
 * indexes, CHECK constraints on microdollar reservation headroom, and FOR UPDATE SKIP
 * LOCKED outbox fencing can only be proven against a real PostgreSQL 17 engine.
 */
import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  EMBEDDING_VECTOR_DIMENSIONS,
  createEntityId,
  readinessResponseSchema,
} from '@ai-companion/shared';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validateApiEnv } from '../../config/env.schema.js';
import { HealthModule } from '../../modules/health/health.module.js';
import { normalizeAndValidateL2Vector1536, normalizeArabicSearchText } from '../ports/index.js';
import { mapPgError } from './database-errors.js';
import { DatabaseModule } from './database.module.js';
import { runMigrations } from './migrate.js';
import * as schema from './schema/index.js';
import { SEED_IDS, seedLocalDatabase } from './seed.js';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'] ?? process.env['DATABASE_URL_DIRECT'];

function makeUnitVector(axisA: number, axisB: number): number[] {
  const raw = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
  raw[axisA] = 0.8;
  raw[axisB] = 0.6;
  return [...normalizeAndValidateL2Vector1536(raw)];
}

describe.skipIf(!testDatabaseUrl)(
  'PostgreSQL 17 + pgvector data model integration (Spec 0002)',
  () => {
    let pool: Pool;
    let db: NodePgDatabase<typeof schema>;

    beforeAll(async () => {
      await runMigrations(testDatabaseUrl!);
      // Idempotency check: running migrations a second time must succeed cleanly.
      await runMigrations(testDatabaseUrl!);
      pool = new Pool({ connectionString: testDatabaseUrl!, max: 5 });
      db = drizzle(pool, { schema });
    }, 30_000);

    afterAll(async () => {
      if (pool) {
        await pool.end();
      }
    });

    it('verifies pgvector extension, all 25 tables, STORED search_vector, and partial HNSW indexes (AC-1, AC-3)', async () => {
      const extRes = await pool.query<{ extname: string }>(
        `SELECT extname FROM pg_extension WHERE extname = 'vector'`,
      );
      expect(extRes.rows).toHaveLength(1);

      const tablesRes = await pool.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
      );
      expect(tablesRes.rows).toHaveLength(25);

      const idxRes = await pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
          'document_chunk_embeddings_openai_hnsw_idx',
          'document_chunk_embeddings_gemini_hnsw_idx',
          'document_chunks_search_vector_gin_idx'
        )`,
      );
      expect(idxRes.rows).toHaveLength(3);
      const openaiIdx = idxRes.rows.find(
        (r) => r.indexname === 'document_chunk_embeddings_openai_hnsw_idx',
      );
      expect(openaiIdx?.indexdef).toContain('USING hnsw');
      expect(openaiIdx?.indexdef).toContain('text-embedding-3-small');
    }, 20_000);

    it('populates bilingual Arabic and English search_vector automatically and matches via @@ (AC-3)', async () => {
      const userId = `u_fts_${createEntityId()}`;
      const spaceId = createEntityId();
      const docId = createEntityId();
      const chunkId = createEntityId();

      const arabicRaw = 'إِنَّ الْمَعْرِفَةَ قُوَّةٌ فِي الْكِتَابَةِ وَالتَّفْكِيرِ';
      const englishRaw = 'Spaced repetition prevents forgetting complex concepts.';
      const combined = `${arabicRaw} ${englishRaw}`;

      await db.insert(schema.user).values({
        id: userId,
        name: 'FTS Reader',
        email: `${userId}@example.test`,
      });
      await db.insert(schema.knowledgeSpaces).values({
        id: spaceId,
        ownerUserId: userId,
        name: 'Bilingual Space',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      });
      await db.insert(schema.documents).values({
        id: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        originalFilename: 'notes.md',
        normalizedFilename: 'notes.md',
        format: 'md',
        mimeType: 'text/markdown',
        byteSize: 512,
        objectStorageKey: `users/${userId}/spaces/${spaceId}/docs/${docId}/notes.md`,
        contentHash: 'a'.repeat(64),
        status: 'indexed',
      });
      await db.insert(schema.documentChunks).values({
        id: chunkId,
        documentId: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        ordinal: 0,
        content: combined,
        normalizedContent: normalizeArabicSearchText(combined),
        tokenCount: 15,
      });

      const arQuery = normalizeArabicSearchText('المعرفة الكتابة');
      const arMatch = await pool.query<{ id: string }>(
        `SELECT id FROM document_chunks
         WHERE owner_user_id = $1
           AND search_vector @@ plainto_tsquery('arabic', $2)`,
        [userId, arQuery],
      );
      expect(arMatch.rows.map((r) => r.id)).toEqual([chunkId]);

      const enMatch = await pool.query<{ id: string }>(
        `SELECT id FROM document_chunks
         WHERE owner_user_id = $1
           AND search_vector @@ plainto_tsquery('english', $2)`,
        [userId, 'forgetting concepts'],
      );
      expect(enMatch.rows.map((r) => r.id)).toEqual([chunkId]);
    }, 20_000);

    it('reindexes a space from OpenAI to Gemini without losing historical message or takeaway citations (AC-3)', async () => {
      const userId = `u_reindex_${createEntityId()}`;
      const spaceId = createEntityId();
      const docId = createEntityId();
      const chunkId = createEntityId();
      const convId = createEntityId();
      const msgId = createEntityId();
      const citationId = createEntityId();
      const takeawayId = createEntityId();
      const takeawayCitationId = createEntityId();

      await db.insert(schema.user).values({
        id: userId,
        name: 'Reindex Reader',
        email: `${userId}@example.test`,
      });
      await db.insert(schema.knowledgeSpaces).values({
        id: spaceId,
        ownerUserId: userId,
        name: 'Reindex Space',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      });
      await db.insert(schema.documents).values({
        id: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        originalFilename: 'book.md',
        normalizedFilename: 'book.md',
        format: 'md',
        mimeType: 'text/markdown',
        byteSize: 256,
        objectStorageKey: `users/${userId}/spaces/${spaceId}/docs/${docId}/book.md`,
        contentHash: 'b'.repeat(64),
        status: 'indexed',
      });
      await db.insert(schema.documentChunks).values({
        id: chunkId,
        documentId: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        ordinal: 0,
        content: 'Immutable chunk text',
        normalizedContent: 'Immutable chunk text',
        tokenCount: 4,
      });
      await db.insert(schema.documentChunkEmbeddings).values({
        id: createEntityId(),
        chunkId,
        documentId: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
        embedding: makeUnitVector(0, 1),
      });
      await db.insert(schema.conversations).values({
        id: convId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        title: 'Book Q&A',
      });
      await db.insert(schema.messages).values({
        id: msgId,
        conversationId: convId,
        ownerUserId: userId,
        role: 'assistant',
        content: 'Grounded answer [1]',
      });
      await db.insert(schema.messageCitations).values({
        id: citationId,
        ownerUserId: userId,
        assistantMessageId: msgId,
        documentId: docId,
        chunkId,
        rank: 1,
      });
      await db.insert(schema.takeaways).values({
        id: takeawayId,
        documentId: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        title: 'Chapter 1',
        summaryMarkdown: '- Core idea',
        language: 'en',
        modelProvider: 'openai',
        modelName: 'gpt-4.1-mini',
      });
      await db.insert(schema.takeawayCitations).values({
        id: takeawayCitationId,
        ownerUserId: userId,
        takeawayId,
        documentId: docId,
        chunkId,
        rank: 1,
      });

      // Write Gemini vectors alongside OpenAI vectors, flip space model, and delete old OpenAI vectors.
      await db.insert(schema.documentChunkEmbeddings).values({
        id: createEntityId(),
        chunkId,
        documentId: docId,
        knowledgeSpaceId: spaceId,
        ownerUserId: userId,
        embeddingProvider: 'google-gemini',
        embeddingModel: 'gemini-embedding-001',
        embedding: makeUnitVector(2, 3),
      });
      await db
        .update(schema.knowledgeSpaces)
        .set({
          embeddingProvider: 'google-gemini',
          embeddingModel: 'gemini-embedding-001',
          targetEmbeddingProvider: null,
          targetEmbeddingModel: null,
          reindexStatus: 'idle',
        })
        .where(eq(schema.knowledgeSpaces.id, spaceId));
      await db
        .delete(schema.documentChunkEmbeddings)
        .where(
          and(
            eq(schema.documentChunkEmbeddings.knowledgeSpaceId, spaceId),
            eq(schema.documentChunkEmbeddings.embeddingModel, 'text-embedding-3-small'),
          ),
        );

      const remainingMsgCitations = await db
        .select()
        .from(schema.messageCitations)
        .where(eq(schema.messageCitations.id, citationId));
      const remainingTakeawayCitations = await db
        .select()
        .from(schema.takeawayCitations)
        .where(eq(schema.takeawayCitations.id, takeawayCitationId));
      expect(remainingMsgCitations).toHaveLength(1);
      expect(remainingTakeawayCitations).toHaveLength(1);
    }, 20_000);

    it('allows duplicate (knowledge_space_id, content_hash) uploads for user confirmation (AC-4)', async () => {
      const userId = `u_dup_${createEntityId()}`;
      const spaceId = createEntityId();
      const sharedHash = 'c'.repeat(64);

      await db.insert(schema.user).values({
        id: userId,
        name: 'Dup Reader',
        email: `${userId}@example.test`,
      });
      await db.insert(schema.knowledgeSpaces).values({
        id: spaceId,
        ownerUserId: userId,
        name: 'Dup Space',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      });

      const doc1 = createEntityId();
      const doc2 = createEntityId();
      await db.insert(schema.documents).values([
        {
          id: doc1,
          knowledgeSpaceId: spaceId,
          ownerUserId: userId,
          originalFilename: 'copy1.txt',
          normalizedFilename: 'copy1.txt',
          format: 'txt',
          mimeType: 'text/plain',
          byteSize: 100,
          objectStorageKey: `users/${userId}/spaces/${spaceId}/docs/${doc1}/copy1.txt`,
          contentHash: sharedHash,
        },
        {
          id: doc2,
          knowledgeSpaceId: spaceId,
          ownerUserId: userId,
          originalFilename: 'copy2.txt',
          normalizedFilename: 'copy2.txt',
          format: 'txt',
          mimeType: 'text/plain',
          byteSize: 100,
          objectStorageKey: `users/${userId}/spaces/${spaceId}/docs/${doc2}/copy2.txt`,
          contentHash: sharedHash,
        },
      ]);

      const matches = await db
        .select()
        .from(schema.documents)
        .where(
          and(
            eq(schema.documents.knowledgeSpaceId, spaceId),
            eq(schema.documents.contentHash, sharedHash),
          ),
        );
      expect(matches).toHaveLength(2);
    }, 20_000);

    it('enforces quota reservation headroom CHECK (23514) and unique purchase token / idempotency keys (23505) (AC-5, AC-8)', async () => {
      const userId = `u_quota_${createEntityId()}`;
      await db.insert(schema.user).values({
        id: userId,
        name: 'Quota User',
        email: `${userId}@example.test`,
      });
      await db.insert(schema.quotaBalances).values({
        ownerUserId: userId,
        managedMicroUsdRemaining: 10_000,
        managedMicroUsdReserved: 0,
        managedMicroUsdSpent: 0,
      });

      // Overspend reservation must fail with 23514 mapped to QUOTA_EXCEEDED (402).
      let caughtReservationError: unknown;
      try {
        await db
          .update(schema.quotaBalances)
          .set({ managedMicroUsdReserved: 15_000 })
          .where(eq(schema.quotaBalances.ownerUserId, userId));
      } catch (err) {
        caughtReservationError = mapPgError(err);
      }
      expect(caughtReservationError).toBeInstanceOf(HttpException);
      expect((caughtReservationError as HttpException).getStatus()).toBe(
        HttpStatus.PAYMENT_REQUIRED,
      );

      // Duplicate purchase_token_hash for 'grant' must fail with 23505 mapped to ConflictException.
      const tokenHash = createHash('sha256').update(createEntityId()).digest('hex');
      await db.insert(schema.quotaGrants).values({
        id: createEntityId(),
        ownerUserId: userId,
        entryType: 'grant',
        source: 'google_play_bundle',
        productId: 'bundle_small',
        purchaseTokenHash: tokenHash,
        microUsdDelta: 500_000,
      });

      let caughtDuplicateGrant: unknown;
      try {
        await db.insert(schema.quotaGrants).values({
          id: createEntityId(),
          ownerUserId: userId,
          entryType: 'grant',
          source: 'google_play_bundle',
          productId: 'bundle_small',
          purchaseTokenHash: tokenHash,
          microUsdDelta: 500_000,
        });
      } catch (err) {
        caughtDuplicateGrant = mapPgError(err);
      }
      expect(caughtDuplicateGrant).toBeInstanceOf(ConflictException);

      // Matching 'revoke' entry for the same purchase_token_hash is allowed.
      await expect(
        db.insert(schema.quotaGrants).values({
          id: createEntityId(),
          ownerUserId: userId,
          entryType: 'revoke',
          source: 'google_play_bundle',
          productId: 'bundle_small',
          purchaseTokenHash: tokenHash,
          microUsdDelta: -500_000,
        }),
      ).resolves.toBeDefined();

      // Duplicate usage_ledger.idempotency_key must fail with 23505.
      const idemKey = `usage_${createEntityId()}`;
      await db.insert(schema.usageLedger).values({
        id: createEntityId(),
        ownerUserId: userId,
        operation: 'chat',
        quotaMode: 'managed',
        provider: 'openai',
        model: 'gpt-4.1-mini',
        inputTokens: 100,
        outputTokens: 50,
        estimatedMicroUsd: 250,
        idempotencyKey: idemKey,
      });

      let caughtDuplicateUsage: unknown;
      try {
        await db.insert(schema.usageLedger).values({
          id: createEntityId(),
          ownerUserId: userId,
          operation: 'chat',
          quotaMode: 'managed',
          provider: 'openai',
          model: 'gpt-4.1-mini',
          inputTokens: 100,
          outputTokens: 50,
          estimatedMicroUsd: 250,
          idempotencyKey: idemKey,
        });
      } catch (err) {
        caughtDuplicateUsage = mapPgError(err);
      }
      expect(caughtDuplicateUsage).toBeInstanceOf(ConflictException);
    }, 20_000);

    it('supports FOR UPDATE SKIP LOCKED outbox leasing, stale lease reclaim, and locked_by fencing (AC-6)', async () => {
      const userId = `u_outbox_${createEntityId()}`;
      const jobId = createEntityId();
      await db.insert(schema.user).values({
        id: userId,
        name: 'Outbox User',
        email: `${userId}@example.test`,
      });
      await db.insert(schema.outboxJobs).values({
        id: jobId,
        ownerUserId: userId,
        topic: 'document.ingest',
        deduplicationJobId: `document.ingest_${jobId}_1`,
        payload: { documentId: jobId },
        status: 'pending',
      });

      // Two concurrent transactions attempting FOR UPDATE SKIP LOCKED must never claim the same row.
      const clientA = await pool.connect();
      const clientB = await pool.connect();
      try {
        await clientA.query('BEGIN');
        await clientB.query('BEGIN');

        const claimA = await clientA.query<{ id: string }>(
          `SELECT id FROM outbox_jobs
           WHERE id = $1 AND status = 'pending' AND available_at <= now()
           FOR UPDATE SKIP LOCKED`,
          [jobId],
        );
        const claimB = await clientB.query<{ id: string }>(
          `SELECT id FROM outbox_jobs
           WHERE id = $1 AND status = 'pending' AND available_at <= now()
           FOR UPDATE SKIP LOCKED`,
          [jobId],
        );

        expect(claimA.rows.map((r) => r.id)).toEqual([jobId]);
        expect(claimB.rows).toHaveLength(0);

        await clientA.query(
          `UPDATE outbox_jobs
           SET status = 'leased', locked_by = 'worker_a', locked_until = now() - interval '5 seconds', attempts = attempts + 1
           WHERE id = $1`,
          [jobId],
        );
        await clientA.query('COMMIT');
        await clientB.query('COMMIT');
      } finally {
        clientA.release();
        clientB.release();
      }

      // Stale lease reclaim by worker_b succeeds; fenced update by stale worker_a affects 0 rows.
      const reclaim = await pool.query<{ id: string }>(
        `UPDATE outbox_jobs
         SET locked_by = 'worker_b', locked_until = now() + interval '60 seconds', attempts = attempts + 1
         WHERE id = $1 AND status = 'leased' AND locked_until <= now()
         RETURNING id`,
        [jobId],
      );
      expect(reclaim.rows).toHaveLength(1);

      const stalePublish = await pool.query(
        `UPDATE outbox_jobs
         SET status = 'published', published_at = now()
         WHERE id = $1 AND locked_by = 'worker_a'`,
        [jobId],
      );
      expect(stalePublish.rowCount).toBe(0);
    }, 20_000);

    it('rejects BullMQ colons in outbox deduplication_job_id and enforces one active BYOK key per provider (AC-1, AC-6, AC-8)', async () => {
      const userId = `u_byok_outbox_${createEntityId()}`;
      await db.insert(schema.user).values({
        id: userId,
        name: 'Constraint Reader',
        email: `${userId}@example.test`,
      });

      let caughtColonError: unknown;
      try {
        await db.insert(schema.outboxJobs).values({
          id: createEntityId(),
          ownerUserId: userId,
          topic: 'document.ingest',
          deduplicationJobId: 'document.ingest:bad:colon',
          payload: {},
        });
      } catch (err) {
        caughtColonError = mapPgError(err);
      }
      expect(caughtColonError).toBeInstanceOf(BadRequestException);

      const baseEnvelope = {
        masterKeyVersion: 'v1',
        wrappedDekBase64: 'AA==',
        dekWrapIvBase64: 'AA==',
        dekWrapAuthTagBase64: 'AA==',
        ciphertextBase64: 'AA==',
        payloadIvBase64: 'AA==',
        payloadAuthTagBase64: 'AA==',
      };

      await db.insert(schema.userApiKeys).values({
        id: createEntityId(),
        ownerUserId: userId,
        provider: 'google-gemini',
        last4: '1234',
        healthStatus: 'active',
        ...baseEnvelope,
      });

      // Second active key for same (owner_user_id, provider) must fail with 23505.
      let caughtSecondActive: unknown;
      try {
        await db.insert(schema.userApiKeys).values({
          id: createEntityId(),
          ownerUserId: userId,
          provider: 'google-gemini',
          last4: '5678',
          healthStatus: 'active',
          ...baseEnvelope,
        });
      } catch (err) {
        caughtSecondActive = mapPgError(err);
      }
      expect(caughtSecondActive).toBeInstanceOf(ConflictException);

      // Revoked key for same provider is permitted alongside the active key.
      await expect(
        db.insert(schema.userApiKeys).values({
          id: createEntityId(),
          ownerUserId: userId,
          provider: 'google-gemini',
          last4: '9999',
          healthStatus: 'revoked',
          ...baseEnvelope,
        }),
      ).resolves.toBeDefined();
    }, 20_000);

    it('blocks cross-tenant composite FK links and supports bottom-up account purge keeping deletion_jobs (AC-2, AC-7)', async () => {
      const userA = `u_tenant_a_${createEntityId()}`;
      const userB = `u_tenant_b_${createEntityId()}`;
      const spaceA = createEntityId();
      const docA = createEntityId();
      const deletionJobId = createEntityId();

      await db.insert(schema.user).values([
        { id: userA, name: 'Tenant A', email: `${userA}@example.test` },
        { id: userB, name: 'Tenant B', email: `${userB}@example.test` },
      ]);
      await db.insert(schema.userProfiles).values({ userId: userA });
      await db.insert(schema.quotaBalances).values({ ownerUserId: userA });
      await db.insert(schema.knowledgeSpaces).values({
        id: spaceA,
        ownerUserId: userA,
        name: 'Private Space A',
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
      });
      await db.insert(schema.documents).values({
        id: docA,
        knowledgeSpaceId: spaceA,
        ownerUserId: userA,
        originalFilename: 'secret.txt',
        normalizedFilename: 'secret.txt',
        format: 'txt',
        mimeType: 'text/plain',
        byteSize: 64,
        objectStorageKey: `users/${userA}/spaces/${spaceA}/docs/${docA}/secret.txt`,
        contentHash: 'e'.repeat(64),
      });

      // Cross-tenant chunk insert (userB referencing userA's document) must fail with 23503.
      let caughtCrossTenant: unknown;
      try {
        await db.insert(schema.documentChunks).values({
          id: createEntityId(),
          documentId: docA,
          knowledgeSpaceId: spaceA,
          ownerUserId: userB,
          ordinal: 0,
          content: 'Injected cross-tenant chunk',
          normalizedContent: 'Injected cross-tenant chunk',
          tokenCount: 3,
        });
      } catch (err) {
        caughtCrossTenant = mapPgError(err);
      }
      expect(caughtCrossTenant).toBeInstanceOf(ConflictException);

      // Direct parent space DELETE while document exists must fail with 23503 (ON DELETE RESTRICT).
      let caughtRestrict: unknown;
      try {
        await db.delete(schema.knowledgeSpaces).where(eq(schema.knowledgeSpaces.id, spaceA));
      } catch (err) {
        caughtRestrict = mapPgError(err);
      }
      expect(caughtRestrict).toBeInstanceOf(ConflictException);

      // Record detached account deletion_jobs audit row, then execute bottom-up account purge.
      await db.insert(schema.deletionJobs).values({
        id: deletionJobId,
        ownerUserId: userA,
        targetType: 'account',
        targetId: userA,
        status: 'running',
        deadlineAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });

      await db.transaction(async (tx) => {
        await tx.delete(schema.documents).where(eq(schema.documents.ownerUserId, userA));
        await tx
          .delete(schema.knowledgeSpaces)
          .where(eq(schema.knowledgeSpaces.ownerUserId, userA));
        await tx.delete(schema.quotaBalances).where(eq(schema.quotaBalances.ownerUserId, userA));
        await tx.delete(schema.userProfiles).where(eq(schema.userProfiles.userId, userA));
        await tx.delete(schema.user).where(eq(schema.user.id, userA));
        await tx
          .update(schema.deletionJobs)
          .set({
            status: 'completed',
            r2PurgedAt: sql`now()`,
            vectorsPurgedAt: sql`now()`,
            cachePurgedAt: sql`now()`,
            completedAt: sql`now()`,
          })
          .where(eq(schema.deletionJobs.id, deletionJobId));
      });

      const auditRows = await db
        .select()
        .from(schema.deletionJobs)
        .where(eq(schema.deletionJobs.id, deletionJobId));
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.status).toBe('completed');
    }, 20_000);

    it('runs db:seed idempotently twice and serves /ready with checks.database = "up" in live mode (AC-8)', async () => {
      await seedLocalDatabase(testDatabaseUrl!, 'development');
      await seedLocalDatabase(testDatabaseUrl!, 'development');

      const seededChunks = await db
        .select()
        .from(schema.documentChunks)
        .where(eq(schema.documentChunks.documentId, SEED_IDS.documentId));
      expect(seededChunks).toHaveLength(2);

      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            validate: () =>
              validateApiEnv({
                ...process.env,
                ADAPTER_MODE: 'live',
                DATABASE_URL: testDatabaseUrl!,
                DATABASE_URL_DIRECT: testDatabaseUrl!,
              }),
          }),
          DatabaseModule,
          HealthModule,
        ],
      }).compile();

      const liveApp = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      try {
        await liveApp.init();
        await liveApp.getHttpAdapter().getInstance().ready();

        const response = await liveApp.inject({
          method: 'GET',
          url: '/ready',
        });

        expect(response.statusCode).toBe(200);
        const parsed = readinessResponseSchema.parse(response.json());
        expect(parsed.adapterMode).toBe('live');
        expect(parsed.status).toBe('ok');
        expect(parsed.checks['database']).toBe('up');
      } finally {
        await liveApp.close();
      }
    }, 20_000);
  },
);
