/**
 * WHY THIS SUITE RUNS AGAINST REAL POSTGRESQL (pgvector:pg17 / Neon):
 * Quota row locking, composite tenant foreign keys, `ON CONFLICT` idempotency, the generated
 * bilingual `search_vector`, and cascade deletes cannot be proved with mocked repositories.
 * Object storage is replaced by an in memory map (no MinIO needed) and embeddings use the
 * deterministic stub (`AI_PROVIDER_MODE=stub`), so the full upload to indexed pipeline, duplicate
 * confirmation, malformed file rejection, horizontal privilege isolation, and deletion
 * accounting run with only PostgreSQL available.
 *
 * Run with:
 *   TEST_DATABASE_URL=postgresql://... pnpm --filter @ai-companion/api test
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import type { ApiEnv } from '../../config/env.schema.js';
import { RoutingEmbeddingAdapter } from '../../infrastructure/ai/embedding.adapters.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { runMigrations } from '../../infrastructure/database/migrate.js';
import {
  documentChunkEmbeddings,
  documentChunks,
  documents,
  knowledgeSpaces,
  outboxJobs,
  quotaBalances,
  usageLedger,
  user,
  userApiKeys,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from '../../infrastructure/ports/index.js';
import { IngestionValidationService } from '../documents/ingestion-validation.service.js';
import { DocumentIngestionService, type IngestJobPayload } from './document-ingestion.service.js';
import { MarkdownChunkerService } from './markdown-chunker.service.js';
import { ResourcePurgeService, type PurgeJobPayload } from './resource-purge.service.js';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'];

function cookieFrom(header: string | string[] | undefined): string {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  return list.map((entry) => entry.split(';')[0]?.trim() ?? '').join('; ');
}

describe.skipIf(!testDatabaseUrl)(
  'Feature 6 (Spec 0005) PostgreSQL integration: note upload, ingestion, isolation, deletion',
  () => {
    let app: NestFastifyApplication;
    let dbService: DatabaseService;
    let ingestion: DocumentIngestionService;
    let purge: ResourcePurgeService;
    const objects = new Map<string, Uint8Array>();
    const createdUserIds: string[] = [];
    const previousEnv: Record<string, string | undefined> = {};
    let ip = 40;

    beforeAll(async () => {
      await runMigrations(testDatabaseUrl!);
      for (const key of [
        'NODE_ENV',
        'ADAPTER_MODE',
        'AI_PROVIDER_MODE',
        'DATABASE_URL',
        'DATABASE_URL_DIRECT',
      ]) {
        previousEnv[key] = process.env[key];
      }
      process.env['NODE_ENV'] = 'test';
      process.env['ADAPTER_MODE'] = 'live';
      process.env['AI_PROVIDER_MODE'] = 'stub';
      process.env['DATABASE_URL'] = testDatabaseUrl!;
      process.env['DATABASE_URL_DIRECT'] = testDatabaseUrl!;

      const { createApiApplication } = await import('../../main.js');
      app = await createApiApplication();

      // Replace the S3 adapter's I/O with an in memory map so no MinIO is required.
      const storage = app.get<ObjectStoragePort>(OBJECT_STORAGE_PORT);
      Object.assign(storage, {
        async putObjectBuffer(req: { objectKey: string; body: Uint8Array }) {
          objects.set(req.objectKey, req.body);
        },
        async inspectUploadedObjectHeader(key: string) {
          const body = objects.get(key);
          return {
            exists: body !== undefined,
            byteLength: body?.byteLength ?? 0,
            contentType: null,
            headerBytes: body?.slice(0, 64) ?? new Uint8Array(),
          };
        },
        async inspectAndHashObject(key: string, headerByteCount: number, maxBytes: number) {
          const body = objects.get(key);
          if (!body) {
            return {
              exists: false,
              byteLength: 0,
              contentType: null,
              headerBytes: new Uint8Array(),
              contentHash: '',
              exceededMaxBytes: false,
            };
          }
          if (body.byteLength > maxBytes) {
            return {
              exists: true,
              byteLength: body.byteLength,
              contentType: null,
              headerBytes: body.slice(0, headerByteCount),
              contentHash: '',
              exceededMaxBytes: true,
            };
          }
          return {
            exists: true,
            byteLength: body.byteLength,
            contentType: null,
            headerBytes: body.slice(0, headerByteCount),
            contentHash: createHash('sha256').update(body).digest('hex'),
            exceededMaxBytes: false,
          };
        },
        async downloadObjectToTempFile(key: string, dest: string) {
          const { writeFile } = await import('node:fs/promises');
          await writeFile(dest, objects.get(key) ?? new Uint8Array());
        },
        async deleteObject(key: string) {
          objects.delete(key);
        },
      });

      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      dbService = app.get(DatabaseService);

      const validation = new IngestionValidationService();
      ingestion = new DocumentIngestionService(
        dbService,
        app.get(ConfigService) as ConfigService<ApiEnv, true>,
        validation,
        new MarkdownChunkerService(),
        storage,
        {
          async parseFromTempFile() {
            return {
              status: 'ok',
              title: null,
              author: null,
              totalPages: 1,
              chapterCount: null,
              detectedLanguage: 'en',
              segments: [],
            };
          },
        },
        new RoutingEmbeddingAdapter('stub'),
        {
          async encryptByokSecret() {
            throw new Error('unused');
          },
          async decryptByokSecret() {
            throw new Error('unused');
          },
          async resolveCredentialForExecution() {
            throw new Error('unused');
          },
        },
        {
          async stageInOutbox() {
            return { outboxId: 'stub' };
          },
          async triggerImmediateRelaySweep() {},
        },
      );
      purge = new ResourcePurgeService(dbService, storage);
    });

    afterAll(async () => {
      if (dbService) {
        const db = dbService.getDb();
        for (const uid of createdUserIds) {
          await db.delete(outboxJobs).where(eq(outboxJobs.ownerUserId, uid));
          await db.delete(usageLedger).where(eq(usageLedger.ownerUserId, uid));
          await db.delete(documents).where(eq(documents.ownerUserId, uid));
          await db.delete(knowledgeSpaces).where(eq(knowledgeSpaces.ownerUserId, uid));
          await db.delete(userApiKeys).where(eq(userApiKeys.ownerUserId, uid));
          await db.delete(quotaBalances).where(eq(quotaBalances.ownerUserId, uid));
          await db.delete(userProfiles).where(eq(userProfiles.userId, uid));
          await db.delete(user).where(eq(user.id, uid));
        }
      }
      await app?.close();
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    });

    async function signUp(label: string): Promise<{ userId: string; cookie: string }> {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        remoteAddress: `10.0.2.${ip++}`,
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          name: label,
          email: `${label}-${Date.now()}@example.test`,
          password: 'correct-horse-battery-staple',
        }),
      });
      expect(response.statusCode).toBe(200);
      const userId = (response.json() as { user: { id: string } }).user.id;
      createdUserIds.push(userId);
      return { userId, cookie: cookieFrom(response.headers['set-cookie']) };
    }

    async function api(
      cookie: string,
      method: 'GET' | 'POST' | 'DELETE',
      url: string,
      payload?: unknown,
    ) {
      return app.inject({
        method,
        url,
        headers: {
          cookie,
          ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      });
    }

    async function createSpace(cookie: string): Promise<string> {
      const res = await api(cookie, 'POST', '/v1/spaces', { name: 'Notes' });
      expect(res.statusCode).toBe(201);
      return (res.json() as { space: { id: string } }).space.id;
    }

    async function runIngestFor(documentId: string): Promise<void> {
      const db = dbService.getDb();
      const rows = await db.select().from(outboxJobs);
      const row = rows.find(
        (r) =>
          r.topic === 'document.ingest' &&
          (r.payload as { documentId?: string }).documentId === documentId,
      );
      expect(row).toBeDefined();
      await ingestion.process(row!.payload as unknown as IngestJobPayload, {
        attemptsMade: 0,
        maxAttempts: 4,
      });
    }

    async function storageUsed(userId: string): Promise<number> {
      const [row] = await dbService
        .getDb()
        .select({ used: quotaBalances.storageBytesUsed })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, userId));
      return Number(row?.used ?? 0);
    }

    it('indexes an Arabic quick note end to end and accounts for storage and usage', async () => {
      const a = await signUp('alice');
      const spaceId = await createSpace(a.cookie);
      const content = '# مقدمة\n\nهذا نص عربي للاختبار.\n\n## تفاصيل\n\nمزيد من النص.';

      const res = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, {
        title: 'ملاحظة',
        content,
      });
      expect(res.statusCode).toBe(201);
      const doc = (res.json() as { document: { id: string; status: string; byteSize: number } })
        .document;
      expect(doc.status).toBe('queued');
      expect(await storageUsed(a.userId)).toBe(doc.byteSize);

      await runIngestFor(doc.id);

      const db = dbService.getDb();
      const [indexed] = await db.select().from(documents).where(eq(documents.id, doc.id));
      expect(indexed?.status).toBe('indexed');
      expect(indexed?.language).toBe('ar');
      const chunks = await db
        .select()
        .from(documentChunks)
        .where(eq(documentChunks.documentId, doc.id));
      const embeds = await db
        .select()
        .from(documentChunkEmbeddings)
        .where(eq(documentChunkEmbeddings.documentId, doc.id));
      expect(chunks.length).toBeGreaterThan(0);
      expect(embeds.length).toBe(chunks.length);
      const ledger = await db.select().from(usageLedger).where(eq(usageLedger.referenceId, doc.id));
      expect(ledger.length).toBe(1);

      // Re running the same job (BullMQ at least once delivery) must not duplicate vectors or ledger rows.
      await runIngestFor(doc.id);
      const embedsAfter = await db
        .select()
        .from(documentChunkEmbeddings)
        .where(eq(documentChunkEmbeddings.documentId, doc.id));
      expect(embedsAfter.length).toBe(chunks.length);

      const detail = await api(a.cookie, 'GET', `/v1/spaces/${spaceId}/documents/${doc.id}`);
      expect(detail.statusCode).toBe(200);
      expect((detail.json() as { document: { chunkCount: number } }).document.chunkCount).toBe(
        chunks.length,
      );
    }, 30_000);

    it('returns 409 DUPLICATE_DOCUMENT with existingDocument and accepts allowDuplicate', async () => {
      const a = await signUp('dupe');
      const spaceId = await createSpace(a.cookie);
      const body = { title: 'Same', content: 'identical content for duplicate detection' };
      expect((await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, body)).statusCode).toBe(
        201,
      );

      const dup = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, body);
      expect(dup.statusCode).toBe(409);
      const envelope = dup.json() as {
        code: string;
        details?: { existingDocument?: { id: string } };
      };
      expect(envelope.code).toBe('DUPLICATE_DOCUMENT');
      expect(envelope.details?.existingDocument?.id).toBeDefined();

      const again = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, {
        ...body,
        allowDuplicate: true,
      });
      expect(again.statusCode).toBe(201);
    }, 30_000);

    it('rejects a PDF renamed to .txt at finalize and leaves storage untouched', async () => {
      const a = await signUp('binary');
      const spaceId = await createSpace(a.cookie);
      const bytes = new TextEncoder().encode('%PDF-1.7 not really text');
      const hash = createHash('sha256').update(bytes).digest('hex');

      const created = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/documents/upload-url`, {
        originalFilename: 'notes.txt',
        format: 'txt',
        byteSize: bytes.byteLength,
        contentHash: hash,
      });
      expect(created.statusCode).toBe(201);
      const documentId = (created.json() as { document: { id: string } }).document.id;

      // Simulate the direct PUT to storage.
      const [row] = await dbService
        .getDb()
        .select()
        .from(documents)
        .where(eq(documents.id, documentId));
      objects.set(row!.objectStorageKey, bytes);

      const finalize = await api(
        a.cookie,
        'POST',
        `/v1/spaces/${spaceId}/documents/${documentId}/finalize`,
        {},
      );
      expect(finalize.statusCode).toBe(422);
      const envelope = finalize.json() as { code: string; details?: { failureCode?: string } };
      expect(envelope.code).toBe('UPLOAD_INVALID');
      expect(envelope.details?.failureCode).toBe('INVALID_FILE_SIGNATURE');
      expect(objects.has(row!.objectStorageKey)).toBe(false);
      expect(await storageUsed(a.userId)).toBe(0);
    }, 30_000);

    it('keeps User B out of User A documents with 404 on every endpoint', async () => {
      const a = await signUp('owner');
      const b = await signUp('intruder');
      const spaceId = await createSpace(a.cookie);
      const created = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, {
        title: 'Private',
        content: 'private note body',
      });
      const documentId = (created.json() as { document: { id: string } }).document.id;

      const base = `/v1/spaces/${spaceId}`;
      for (const [method, url] of [
        ['GET', `${base}/documents`],
        ['GET', `${base}/documents/${documentId}`],
        ['GET', `${base}/documents/${documentId}/chunks`],
        ['POST', `${base}/documents/${documentId}/retry`],
        ['POST', `${base}/documents/${documentId}/finalize`],
        ['DELETE', `${base}/documents/${documentId}`],
      ] as const) {
        const res = await api(b.cookie, method, url, method === 'POST' ? {} : undefined);
        expect(res.statusCode, `${method} ${url}`).toBe(404);
      }
    }, 30_000);

    it('decrements storage only when the removed note was counted, and purges its object', async () => {
      const a = await signUp('remover');
      const spaceId = await createSpace(a.cookie);

      const created = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, {
        title: 'Counted',
        content: 'this one is counted against storage',
      });
      const doc = (created.json() as { document: { id: string; byteSize: number } }).document;
      expect(await storageUsed(a.userId)).toBe(doc.byteSize);

      const removed = await api(a.cookie, 'DELETE', `/v1/spaces/${spaceId}/documents/${doc.id}`);
      expect(removed.statusCode).toBe(200);

      const list = await api(a.cookie, 'GET', `/v1/spaces/${spaceId}/documents`);
      expect((list.json() as { items: unknown[] }).items.length).toBe(0);

      const [outbox] = await dbService
        .getDb()
        .select()
        .from(outboxJobs)
        .where(eq(outboxJobs.deduplicationJobId, `resource.hard-purge_document_${doc.id}`));
      await purge.purge(outbox!.payload as unknown as PurgeJobPayload);
      expect(await storageUsed(a.userId)).toBe(0);

      // Replaying the purge must not push usage below zero or throw.
      await purge.purge(outbox!.payload as unknown as PurgeJobPayload);
      expect(await storageUsed(a.userId)).toBe(0);

      // A never queued upload (no ingestion_jobs row) is never counted, so removing it keeps usage at 0.
      const bytes = new TextEncoder().encode('never finalized');
      const pending = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/documents/upload-url`, {
        originalFilename: 'draft.txt',
        format: 'txt',
        byteSize: bytes.byteLength,
        contentHash: createHash('sha256').update(bytes).digest('hex'),
      });
      const pendingId = (pending.json() as { document: { id: string } }).document.id;
      expect(
        (await api(a.cookie, 'DELETE', `/v1/spaces/${spaceId}/documents/${pendingId}`)).statusCode,
      ).toBe(200);
      const [pendingOutbox] = await dbService
        .getDb()
        .select()
        .from(outboxJobs)
        .where(eq(outboxJobs.deduplicationJobId, `resource.hard-purge_document_${pendingId}`));
      expect((pendingOutbox!.payload as { storageCounted?: boolean }).storageCounted).toBe(false);
      await purge.purge(pendingOutbox!.payload as unknown as PurgeJobPayload);
      expect(await storageUsed(a.userId)).toBe(0);
    }, 30_000);

    it('handles missing upload, finalize idempotency, retryable vs terminal retry, and archived spaces (AC-2, AC-3, AC-7)', async () => {
      // covers: Spec 0005 AC-2, AC-3, AC-7
      const a = await signUp('lifecycle');
      const spaceId = await createSpace(a.cookie);
      const bytes = new TextEncoder().encode('# Hello\n\nBody text');
      const hash = createHash('sha256').update(bytes).digest('hex');

      const created = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/documents/upload-url`, {
        originalFilename: 'hello.md',
        format: 'md',
        byteSize: bytes.byteLength,
        contentHash: hash,
      });
      expect(created.statusCode).toBe(201);
      const docId = (created.json() as { document: { id: string } }).document.id;

      // Missing R2 object -> 409 UPLOAD_NOT_FOUND keeping status = uploaded
      const missing = await api(
        a.cookie,
        'POST',
        `/v1/spaces/${spaceId}/documents/${docId}/finalize`,
        {},
      );
      expect(missing.statusCode).toBe(409);
      expect((missing.json() as { code: string }).code).toBe('UPLOAD_NOT_FOUND');

      // Put bytes and finalize twice -> second call is idempotent 200
      const [row] = await dbService.getDb().select().from(documents).where(eq(documents.id, docId));
      objects.set(row!.objectStorageKey, bytes);
      const firstFinalize = await api(
        a.cookie,
        'POST',
        `/v1/spaces/${spaceId}/documents/${docId}/finalize`,
        {},
      );
      expect(firstFinalize.statusCode).toBe(200);
      const secondFinalize = await api(
        a.cookie,
        'POST',
        `/v1/spaces/${spaceId}/documents/${docId}/finalize`,
        {},
      );
      expect(secondFinalize.statusCode).toBe(200);

      // Mark failed with terminal code -> retry rejected with 409 INVALID_STATE_TRANSITION
      await dbService
        .getDb()
        .update(documents)
        .set({ status: 'failed', failureCode: 'INVALID_FILE_SIGNATURE' })
        .where(eq(documents.id, docId));
      const terminalRetry = await api(
        a.cookie,
        'POST',
        `/v1/spaces/${spaceId}/documents/${docId}/retry`,
      );
      expect(terminalRetry.statusCode).toBe(409);
      expect((terminalRetry.json() as { code: string }).code).toBe('INVALID_STATE_TRANSITION');

      // Mark failed with retryable code -> retry succeeds and transitions to queued
      await dbService
        .getDb()
        .update(documents)
        .set({ status: 'failed', failureCode: 'EMBEDDING_PROVIDER_RATE_LIMITED' })
        .where(eq(documents.id, docId));
      const okRetry = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/documents/${docId}/retry`);
      expect(okRetry.statusCode).toBe(200);
      expect((okRetry.json() as { document: { status: string } }).document.status).toBe('queued');

      // Archiving space blocks new uploads and quick notes with 409 SPACE_ARCHIVED
      expect((await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/archive`)).statusCode).toBe(200);
      const archivedNote = await api(a.cookie, 'POST', `/v1/spaces/${spaceId}/notes`, {
        title: 'Blocked',
        content: 'Cannot add to archived space',
      });
      expect(archivedNote.statusCode).toBe(409);
      expect((archivedNote.json() as { code: string }).code).toBe('SPACE_ARCHIVED');
    }, 30_000);
  },
);
