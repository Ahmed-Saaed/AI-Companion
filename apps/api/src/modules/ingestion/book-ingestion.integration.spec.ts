/**
 * WHY THIS INTEGRATION SUITE RUNS AGAINST REAL POSTGRESQL (pgvector:pg17 / Neon):
 * Verifies Spec 0007 end-to-end across real Fastify HTTP routes, Better Auth sessions,
 * streaming finalize (inspectAndHashObject), real IsolatedDocumentParserAdapter
 * (worker_threads PDF extraction), atomic storage_accounted release + r2_only purge
 * without double decrement on DELETE, COALESCE(title, original_filename) + pageEnd
 * retrieval projection, and push token registration / shared-device reassignment /
 * idempotent unregister.
 *
 * Run with:
 *   TEST_DATABASE_URL=postgresql://... pnpm --filter @ai-companion/api exec vitest run src/modules/ingestion/book-ingestion.integration.spec.ts
 */
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConfigService } from '@nestjs/config';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { and, eq } from 'drizzle-orm';
import type { ApiEnv } from '../../config/env.schema.js';
import { RoutingEmbeddingAdapter } from '../../infrastructure/ai/embedding.adapters.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { runMigrations } from '../../infrastructure/database/migrate.js';
import {
  documents,
  ingestionJobs,
  knowledgeSpaces,
  outboxJobs,
  pushTokens,
  quotaBalances,
  usageLedger,
  user,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';
import { IsolatedDocumentParserAdapter } from '../../infrastructure/parser/isolated-document-parser.adapter.js';
import { OBJECT_STORAGE_PORT, type ObjectStoragePort } from '../../infrastructure/ports/index.js';
import { PostgresHybridRetrievalAdapter } from '../../infrastructure/retrieval/postgres-hybrid-retrieval.adapter.js';
import { IngestionValidationService } from '../documents/ingestion-validation.service.js';
import { DocumentIngestionService, type IngestJobPayload } from './document-ingestion.service.js';
import { MarkdownChunkerService } from './markdown-chunker.service.js';
import { ResourcePurgeService, type PurgeJobPayload } from './resource-purge.service.js';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'];

function cookieFrom(header: string | string[] | undefined): string {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  return list.map((entry) => entry.split(';')[0]?.trim() ?? '').join('; ');
}

function buildMinimalPdf(pages: readonly string[], title?: string, author?: string): Buffer {
  const objects: string[] = [];
  const pageObjStart = 4;
  const kidsRefs: string[] = [];
  for (let i = 0; i < pages.length; i += 1) {
    kidsRefs.push(`${pageObjStart + i * 2} 0 R`);
  }
  const infoObjId = pageObjStart + pages.length * 2;
  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  for (let i = 0; i < pages.length; i += 1) {
    const pageObjId = pageObjStart + i * 2;
    const contentObjId = pageObjId + 1;
    const escaped = (pages[i] ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    );
  }

  const infoParts: string[] = [];
  if (title) infoParts.push(`/Title (${title})`);
  if (author) infoParts.push(`/Author (${author})`);
  objects.push(`${infoObjId} 0 obj\n<< ${infoParts.join(' ')} >>\nendobj\n`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoObjId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

describe.skipIf(!testDatabaseUrl)(
  'Feature 8 (Spec 0007) PostgreSQL integration: PDF book ingestion, storage_accounted, retrieval, and push tokens',
  () => {
    let app: NestFastifyApplication;
    let dbService: DatabaseService;
    let ingestion: DocumentIngestionService;
    let purge: ResourcePurgeService;
    let retrieval: PostgresHybridRetrievalAdapter;
    const objects = new Map<string, Uint8Array>();
    const createdUserIds: string[] = [];
    const savedEnv = new Map<string, string | undefined>();
    let ipCounter = 10;

    beforeAll(async () => {
      const overrides: Record<string, string> = {
        NODE_ENV: 'test',
        ADAPTER_MODE: 'live',
        AI_PROVIDER_MODE: 'stub',
        DATABASE_URL: testDatabaseUrl!,
        DATABASE_URL_DIRECT: testDatabaseUrl!,
        BETTER_AUTH_SECRET: 'integration_test_only_secret_32_characters_minimum',
        BETTER_AUTH_URL: 'http://localhost:3000',
      };
      for (const [key, value] of Object.entries(overrides)) {
        savedEnv.set(key, process.env[key]);
        process.env[key] = value;
      }

      await runMigrations(testDatabaseUrl!);
      const { createApiApplication } = await import('../../main.js');
      app = await createApiApplication();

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
          await writeFile(dest, objects.get(key) ?? new Uint8Array());
        },
        async deleteObject(key: string) {
          objects.delete(key);
        },
      });

      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      dbService = app.get(DatabaseService);
      retrieval = new PostgresHybridRetrievalAdapter(dbService);

      ingestion = new DocumentIngestionService(
        dbService,
        app.get(ConfigService) as ConfigService<ApiEnv, true>,
        new IngestionValidationService(),
        new MarkdownChunkerService(),
        storage,
        new IsolatedDocumentParserAdapter(),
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
    }, 60_000);

    afterAll(async () => {
      if (dbService) {
        const db = dbService.getDb();
        for (const userId of createdUserIds) {
          await db.delete(outboxJobs).where(eq(outboxJobs.ownerUserId, userId));
          await db.delete(usageLedger).where(eq(usageLedger.ownerUserId, userId));
          await db.delete(documents).where(eq(documents.ownerUserId, userId));
          await db.delete(knowledgeSpaces).where(eq(knowledgeSpaces.ownerUserId, userId));
          await db.delete(pushTokens).where(eq(pushTokens.ownerUserId, userId));
          await db.delete(quotaBalances).where(eq(quotaBalances.ownerUserId, userId));
          await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
          await db.delete(user).where(eq(user.id, userId));
        }
      }
      if (app) {
        await app.close();
      }
      for (const [key, value] of savedEnv.entries()) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }, 30_000);

    async function signUp(tag: string) {
      const email = `book-int-${tag}-${Date.now()}@example.com`;
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        remoteAddress: `10.0.8.${ipCounter++}`,
        headers: { 'content-type': 'application/json' },
        payload: { name: `Reader ${tag}`, email, password: 'ValidPassword123!' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ user: { id: string } }>();
      createdUserIds.push(body.user.id);
      return { userId: body.user.id, cookie: cookieFrom(res.headers['set-cookie']) };
    }

    async function createSpace(cookie: string, name: string): Promise<string> {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/spaces',
        headers: { cookie, 'content-type': 'application/json' },
        payload: { name },
      });
      expect(res.statusCode).toBe(201);
      return res.json<{ space: { id: string } }>().space.id;
    }

    async function latestOutbox(userId: string, topic: string) {
      const rows = await dbService
        .getDb()
        .select()
        .from(outboxJobs)
        .where(and(eq(outboxJobs.ownerUserId, userId), eq(outboxJobs.topic, topic)));
      return rows[rows.length - 1];
    }

    it('uploads, finalizes, parses in worker_threads, indexes a digital PDF, projects title/pageEnd in retrieval, and stages notification.push (AC-2, AC-3, AC-4, AC-5, AC-6)', async () => {
      const reader = await signUp('pdf-ok');
      const spaceId = await createSpace(reader.cookie, 'Philosophy Books');
      const pdfBytes = buildMinimalPdf(
        [
          'Page one explains historical cycles and social solidarity in clear digital text for indexing.',
          'Page two expands on urban civilization and economic specialization with ample detail.',
        ],
        'Muqaddimah Notes',
        'Ibn Khaldun',
      );
      const hash = createHash('sha256').update(pdfBytes).digest('hex');

      const uploadUrlRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${spaceId}/documents/upload-url`,
        headers: { cookie: reader.cookie, 'content-type': 'application/json' },
        payload: {
          originalFilename: 'muqaddimah.pdf',
          format: 'pdf',
          byteSize: pdfBytes.byteLength,
          contentHash: hash,
        },
      });
      expect(uploadUrlRes.statusCode).toBe(201);
      const { document: uploadedDoc } = uploadUrlRes.json<{ document: { id: string } }>();

      const [dbDoc] = await dbService
        .getDb()
        .select({ key: documents.objectStorageKey })
        .from(documents)
        .where(eq(documents.id, uploadedDoc.id));
      objects.set(dbDoc!.key, pdfBytes);

      const finalizeRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${spaceId}/documents/${uploadedDoc.id}/finalize`,
        headers: { cookie: reader.cookie, 'content-type': 'application/json' },
        payload: {},
      });
      expect(finalizeRes.statusCode).toBe(200);
      expect(finalizeRes.json<{ document: { status: string } }>().document.status).toBe('queued');

      const ingestOutbox = await latestOutbox(reader.userId, 'document.ingest');
      expect(ingestOutbox).toBeDefined();
      await ingestion.process(ingestOutbox!.payload as unknown as IngestJobPayload, {
        attemptsMade: 0,
        maxAttempts: 4,
      });

      // Verify document metadata, progress_percent = 100, and storage_accounted = true
      const detailRes = await app.inject({
        method: 'GET',
        url: `/v1/spaces/${spaceId}/documents/${uploadedDoc.id}`,
        headers: { cookie: reader.cookie },
      });
      expect(detailRes.statusCode).toBe(200);
      const detail = detailRes.json<{
        document: {
          status: string;
          title: string | null;
          author: string | null;
          pageCount: number | null;
          latestJobProgressPercent: number | null;
          latestJob: { progressPercent: number } | null;
        };
      }>().document;
      expect(detail.status).toBe('indexed');
      expect(detail.title).toBe('Muqaddimah Notes');
      expect(detail.author).toBe('Ibn Khaldun');
      expect(detail.pageCount).toBe(2);
      expect(detail.latestJobProgressPercent).toBe(100);
      expect(detail.latestJob?.progressPercent).toBe(100);

      // Verify listDocuments returns latestJobProgressPercent via LATERAL/subquery
      const listRes = await app.inject({
        method: 'GET',
        url: `/v1/spaces/${spaceId}/documents`,
        headers: { cookie: reader.cookie },
      });
      expect(listRes.statusCode).toBe(200);
      const listed = listRes.json<{
        items: Array<{ id: string; latestJobProgressPercent: number | null }>;
      }>().items;
      expect(listed.find((d) => d.id === uploadedDoc.id)?.latestJobProgressPercent).toBe(100);

      // Verify chunks expose pageNumber and pageEnd
      const chunksRes = await app.inject({
        method: 'GET',
        url: `/v1/spaces/${spaceId}/documents/${uploadedDoc.id}/chunks`,
        headers: { cookie: reader.cookie },
      });
      expect(chunksRes.statusCode).toBe(200);
      const chunkItems = chunksRes.json<{
        items: Array<{ pageNumber: number | null; pageEnd: number | null }>;
      }>().items;
      expect(chunkItems.length).toBeGreaterThan(0);
      expect(chunkItems[0]?.pageNumber).toBe(1);
      expect(chunkItems[0]?.pageEnd).toBe(2);

      // Verify retrieval projects COALESCE(title, original_filename) and pageEnd
      const embedder = new RoutingEmbeddingAdapter('stub');
      const queryVec = await embedder.embedBatch({
        credential: { quotaMode: 'byok', provider: 'openai', apiKey: 'stub' },
        model: 'text-embedding-3-small',
        purpose: 'query',
        texts: ['historical cycles social solidarity'],
        signal: new AbortController().signal,
      });
      const hits = await retrieval.searchHybrid({
        ownerUserId: reader.userId,
        knowledgeSpaceId: spaceId,
        embeddingProvider: 'openai',
        embeddingModel: 'text-embedding-3-small',
        queryVector1536: queryVec.vectors[0]!,
        rawQueryText: 'historical cycles social solidarity',
        normalizedQueryText: 'historical cycles social solidarity',
        languageHint: 'en',
        limit: 5,
      });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]?.documentTitle).toBe('Muqaddimah Notes');
      expect(hits[0]?.pageNumber).toBe(1);
      expect(hits[0]?.pageEnd).toBe(2);

      // Verify notification.push outbox row staged
      const pushOutbox = await latestOutbox(reader.userId, 'notification.push');
      expect(pushOutbox).toBeDefined();
      expect(pushOutbox?.payload).toMatchObject({
        documentId: uploadedDoc.id,
        outcome: 'indexed',
      });
    }, 30_000);

    it('releases storage_bytes_used once and purges R2 on SCANNED_IMAGE_PDF_UNSUPPORTED without double decrement on DELETE (AC-2, AC-4, AC-5)', async () => {
      const reader = await signUp('pdf-scanned');
      const spaceId = await createSpace(reader.cookie, 'Scanned Test');
      const scannedPdf = buildMinimalPdf(['p1', 'p2']);
      const hash = createHash('sha256').update(scannedPdf).digest('hex');

      const uploadUrlRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${spaceId}/documents/upload-url`,
        headers: { cookie: reader.cookie, 'content-type': 'application/json' },
        payload: {
          originalFilename: 'scan.pdf',
          format: 'pdf',
          byteSize: scannedPdf.byteLength,
          contentHash: hash,
        },
      });
      expect(uploadUrlRes.statusCode).toBe(201);
      const { document: uploadedDoc } = uploadUrlRes.json<{ document: { id: string } }>();

      const [dbDoc] = await dbService
        .getDb()
        .select({ key: documents.objectStorageKey })
        .from(documents)
        .where(eq(documents.id, uploadedDoc.id));
      objects.set(dbDoc!.key, scannedPdf);

      await app.inject({
        method: 'POST',
        url: `/v1/spaces/${spaceId}/documents/${uploadedDoc.id}/finalize`,
        headers: { cookie: reader.cookie, 'content-type': 'application/json' },
        payload: {},
      });

      const [quotaAfterFinalize] = await dbService
        .getDb()
        .select({ used: quotaBalances.storageBytesUsed })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, reader.userId));
      expect(Number(quotaAfterFinalize?.used)).toBe(scannedPdf.byteLength);

      const ingestOutbox = await latestOutbox(reader.userId, 'document.ingest');
      await expect(
        ingestion.process(ingestOutbox!.payload as unknown as IngestJobPayload, {
          attemptsMade: 0,
          maxAttempts: 4,
        }),
      ).rejects.toThrow('SCANNED_IMAGE_PDF_UNSUPPORTED');

      // Storage must already be released to 0 and r2_only purge staged
      const [quotaAfterFail] = await dbService
        .getDb()
        .select({ used: quotaBalances.storageBytesUsed })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, reader.userId));
      expect(Number(quotaAfterFail?.used)).toBe(0);

      const r2PurgeOutbox = await latestOutbox(reader.userId, 'resource.hard-purge');
      expect(r2PurgeOutbox?.payload).toMatchObject({ mode: 'r2_only' });
      await purge.purge(r2PurgeOutbox!.payload as unknown as PurgeJobPayload);
      expect(objects.has(dbDoc!.key)).toBe(false);

      // Failed document row is still visible until the user deletes it
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/v1/spaces/${spaceId}/documents/${uploadedDoc.id}`,
        headers: { cookie: reader.cookie },
      });
      expect(delRes.statusCode).toBe(200);

      const fullPurgeOutbox = await latestOutbox(reader.userId, 'resource.hard-purge');
      expect(fullPurgeOutbox?.payload).toMatchObject({ storageCounted: false });
      await purge.purge(fullPurgeOutbox!.payload as unknown as PurgeJobPayload);

      const [quotaAfterDelete] = await dbService
        .getDb()
        .select({ used: quotaBalances.storageBytesUsed })
        .from(quotaBalances)
        .where(eq(quotaBalances.ownerUserId, reader.userId));
      expect(Number(quotaAfterDelete?.used)).toBe(0);

      // Confirm ingestion_jobs progress_percent stayed frozen (< 100)
      const [jobRow] = await dbService
        .getDb()
        .select({ progressPercent: ingestionJobs.progressPercent })
        .from(ingestionJobs)
        .where(eq(ingestionJobs.documentId, uploadedDoc.id));
      expect(jobRow).toBeUndefined(); // cascaded on final document delete
    }, 30_000);

    it('registers, reassigns across shared-device users, hydrates /v1/me, and idempotently unregisters push tokens (AC-6, AC-8, AC-9)', async () => {
      const userA = await signUp('push-a');
      const userB = await signUp('push-b');
      const sharedToken = `ExponentPushToken[shared_${Date.now()}_device]`;

      const regA = await app.inject({
        method: 'PUT',
        url: '/v1/me/push-tokens',
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: {
          expoPushToken: sharedToken,
          platform: 'android',
          bookNotificationsEnabled: true,
        },
      });
      expect(regA.statusCode).toBe(200);
      expect(regA.json()).toEqual({ registered: true, bookNotificationsEnabled: true });

      const meA = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: userA.cookie },
      });
      expect(meA.statusCode).toBe(200);
      expect(meA.json<{ bookNotificationsEnabled: boolean }>().bookNotificationsEnabled).toBe(true);

      // User B signs in on same device and reclaims token -> User A loses ownership
      const regB = await app.inject({
        method: 'PUT',
        url: '/v1/me/push-tokens',
        headers: { cookie: userB.cookie, 'content-type': 'application/json' },
        payload: { expoPushToken: sharedToken, platform: 'android' },
      });
      expect(regB.statusCode).toBe(200);

      const meAAfterReclaim = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: userA.cookie },
      });
      expect(
        meAAfterReclaim.json<{ bookNotificationsEnabled: boolean }>().bookNotificationsEnabled,
      ).toBe(false);

      // User A attempting to unregister User B's token returns 200 idempotently without deleting B's row
      const foreignUnreg = await app.inject({
        method: 'POST',
        url: '/v1/me/push-tokens/unregister',
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: { expoPushToken: sharedToken },
      });
      expect(foreignUnreg.statusCode).toBe(200);
      expect(foreignUnreg.json()).toEqual({ unregistered: true });

      const meBStillOwned = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: userB.cookie },
      });
      expect(
        meBStillOwned.json<{ bookNotificationsEnabled: boolean }>().bookNotificationsEnabled,
      ).toBe(true);

      // User B unregisters cleanly
      const unregB = await app.inject({
        method: 'POST',
        url: '/v1/me/push-tokens/unregister',
        headers: { cookie: userB.cookie, 'content-type': 'application/json' },
        payload: { expoPushToken: sharedToken },
      });
      expect(unregB.statusCode).toBe(200);
      const meBAfterUnreg = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: userB.cookie },
      });
      expect(
        meBAfterUnreg.json<{ bookNotificationsEnabled: boolean }>().bookNotificationsEnabled,
      ).toBe(false);
    }, 30_000);
  },
);
