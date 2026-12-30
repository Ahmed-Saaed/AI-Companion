/**
 * WHY THIS SUITE RUNS AGAINST REAL POSTGRESQL (pgvector:pg17 / Neon):
 * Verifies live HTTP routes for POST /v1/spaces/:spaceId/search (hybrid HNSW + bilingual
 * Arabic/English FTS, exact mode, AND format/document filtering, archived space read-only
 * access, status='indexed' isolation, cross-tenant 404 non-enumeration) and
 * GET /v1/spaces/:spaceId/documents/:documentId/chunks (aroundOrdinal, beforeOrdinal,
 * out-of-bounds aroundOrdinal, and 400 rejection of multiple cursors).
 *
 * Run with:
 *   TEST_DATABASE_URL=postgresql://... pnpm --filter @ai-companion/api exec vitest run src/modules/search/search.integration.spec.ts
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  createEntityId,
  normalizeArabicSearchText,
  type ListDocumentChunksResponse,
  type SearchSpaceResponse,
} from '@ai-companion/shared';
import { inArray } from 'drizzle-orm';
import { deterministicStubVector } from '../../infrastructure/ai/embedding.adapters.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { runMigrations } from '../../infrastructure/database/migrate.js';
import {
  documentChunkEmbeddings,
  documentChunks,
  documents,
  knowledgeSpaces,
  quotaBalances,
  user,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'];

describe.skipIf(!testDatabaseUrl)(
  'Feature 10 (Spec 0009) PostgreSQL integration: bilingual semantic search and memory-safe chunk windowing',
  () => {
    let app: NestFastifyApplication;
    let dbService: DatabaseService;
    let baseUrl: string;
    const createdUserIds: string[] = [];
    const previousEnv: Record<string, string | undefined> = {};

    let userA: { userId: string; cookie: string };
    let userB: { userId: string; cookie: string };
    let spaceAId: string;
    let archivedSpaceId: string;
    let bookDocId: string;
    let noteDocId: string;
    let processingDocId: string;
    let bigDocId: string;

    async function signUp(
      name: string,
      email: string,
      password: string,
    ): Promise<{ userId: string; cookie: string }> {
      const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ name, email, password }),
      });
      if (!res.ok) {
        throw new Error(`Sign-up failed (${res.status}): ${await res.text()}`);
      }
      const setCookies = res.headers.getSetCookie();
      const cookie = setCookies.map((c) => c.split(';')[0] ?? '').join('; ');
      const body = (await res.json()) as { user: { id: string } };
      createdUserIds.push(body.user.id);
      return { userId: body.user.id, cookie };
    }

    async function insertIndexedDocWithChunks(params: {
      ownerUserId: string;
      spaceId: string;
      title: string;
      filename: string;
      format: 'pdf' | 'epub' | 'md' | 'txt';
      status?: 'indexed' | 'extracting' | 'failed';
      chunks: Array<{
        ordinal: number;
        content: string;
        pageNumber?: number;
        pageEnd?: number;
        chapterTitle?: string;
        sectionPath?: string;
      }>;
    }): Promise<string> {
      const docId = createEntityId();
      const hash = createHash('sha256').update(`${docId}:${params.filename}`).digest('hex');
      const db = dbService.getDb();

      await db.insert(documents).values({
        id: docId,
        knowledgeSpaceId: params.spaceId,
        ownerUserId: params.ownerUserId,
        originalFilename: params.filename,
        normalizedFilename: params.filename,
        title: params.title,
        format: params.format,
        mimeType: params.format === 'pdf' ? 'application/pdf' : 'text/markdown; charset=utf-8',
        objectStorageKey: `test/${docId}/${params.filename}`,
        byteSize: 2048,
        contentHash: hash,
        status: params.status ?? 'indexed',
        indexedAt: (params.status ?? 'indexed') === 'indexed' ? new Date() : null,
      });

      for (const ch of params.chunks) {
        const chunkId = createEntityId();
        await db.insert(documentChunks).values({
          id: chunkId,
          documentId: docId,
          knowledgeSpaceId: params.spaceId,
          ownerUserId: params.ownerUserId,
          ordinal: ch.ordinal,
          content: ch.content,
          normalizedContent: normalizeArabicSearchText(ch.content),
          tokenCount: 32,
          pageNumber: ch.pageNumber ?? null,
          sectionPath: ch.sectionPath ?? null,
          metadata: {
            ...(ch.pageEnd !== undefined ? { pageEnd: ch.pageEnd } : {}),
            ...(ch.chapterTitle !== undefined ? { chapterTitle: ch.chapterTitle } : {}),
          },
        });

        await db.insert(documentChunkEmbeddings).values({
          id: createEntityId(),
          chunkId,
          documentId: docId,
          knowledgeSpaceId: params.spaceId,
          ownerUserId: params.ownerUserId,
          embeddingProvider: 'openai',
          embeddingModel: 'text-embedding-3-small',
          embedding: deterministicStubVector(ch.content),
        });
      }

      return docId;
    }

    beforeAll(async () => {
      const overrides: Record<string, string> = {
        NODE_ENV: 'test',
        ADAPTER_MODE: 'live',
        AI_PROVIDER_MODE: 'stub',
        DATABASE_URL: testDatabaseUrl!,
        BETTER_AUTH_SECRET: 'test-secret-0123456789abcdef0123456789abcdef',
        BETTER_AUTH_URL: 'http://127.0.0.1:0',
        BYOK_MASTER_KEY_CURRENT: Buffer.alloc(32, 7).toString('base64'),
      };
      for (const [k, v] of Object.entries(overrides)) {
        previousEnv[k] = process.env[k];
        process.env[k] = v;
      }

      await runMigrations(testDatabaseUrl!);

      const { createApiApplication } = await import('../../main.js');
      app = await createApiApplication();
      await app.listen(0, '127.0.0.1');
      const addr = app.getHttpServer().address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      dbService = app.get(DatabaseService);

      const suffix = randomUUID().slice(0, 8);
      userA = await signUp('Reader A', `search-a-${suffix}@example.com`, 'StrongPass!123');
      userB = await signUp('Reader B', `search-b-${suffix}@example.com`, 'StrongPass!123');

      const db = dbService.getDb();
      spaceAId = createEntityId();
      archivedSpaceId = createEntityId();
      await db.insert(knowledgeSpaces).values([
        {
          id: spaceAId,
          ownerUserId: userA.userId,
          name: 'Bilingual Study Space',
          embeddingProvider: 'openai',
          embeddingModel: 'text-embedding-3-small',
        },
        {
          id: archivedSpaceId,
          ownerUserId: userA.userId,
          name: 'Archived History Space',
          embeddingProvider: 'openai',
          embeddingModel: 'text-embedding-3-small',
          archivedAt: new Date(),
        },
      ]);

      bookDocId = await insertIndexedDocWithChunks({
        ownerUserId: userA.userId,
        spaceId: spaceAId,
        title: 'مقدمة ابن خلدون',
        filename: 'muqaddimah.pdf',
        format: 'pdf',
        chunks: [
          {
            ordinal: 0,
            content:
              'تُعَدُّ العَصَبِيَّةُ المِحْوَرَ الأَسَاسِيَّ فِي قِيَامِ الدُّوَلِ وَتَمَاسُكِ المُجْتَمَعَاتِ، وَتَقُومُ مَعْرِفَةُ التَّارِيخِ فِي الإِسْلَامِ عَلَى النَّقْدِ.',
            pageNumber: 42,
            pageEnd: 43,
            chapterTitle: 'الفصل الثاني',
            sectionPath: 'الفصل الثاني > العصبية',
          },
        ],
      });

      noteDocId = await insertIndexedDocWithChunks({
        ownerUserId: userA.userId,
        spaceId: spaceAId,
        title: 'Memory Systems Notes',
        filename: 'memory-notes.md',
        format: 'md',
        chunks: [
          {
            ordinal: 0,
            content:
              'Spaced repetition and active retrieval practice strengthen long term memory traces far better than rereading.',
            sectionPath: 'Memory > Spaced Repetition',
          },
        ],
      });

      processingDocId = await insertIndexedDocWithChunks({
        ownerUserId: userA.userId,
        spaceId: spaceAId,
        title: 'Unfinished Draft',
        filename: 'unfinished.md',
        format: 'md',
        status: 'extracting',
        chunks: [
          {
            ordinal: 0,
            content: 'Spaced repetition secret unpublished chunk that must never appear in search.',
          },
        ],
      });

      // Archived space indexed doc (must still be searchable read-only)
      await insertIndexedDocWithChunks({
        ownerUserId: userA.userId,
        spaceId: archivedSpaceId,
        title: 'Archived Book',
        filename: 'archived.pdf',
        format: 'pdf',
        chunks: [
          {
            ordinal: 0,
            content: 'Archived space wisdom about historical cycles and civic resilience.',
            pageNumber: 7,
          },
        ],
      });

      // 30-chunk document for aroundOrdinal / beforeOrdinal windowing tests
      bigDocId = await insertIndexedDocWithChunks({
        ownerUserId: userA.userId,
        spaceId: spaceAId,
        title: 'Long Reference Book',
        filename: 'long-book.pdf',
        format: 'pdf',
        chunks: Array.from({ length: 30 }, (_, ordinal) => ({
          ordinal,
          content: `Chunk ordinal ${ordinal} body text for bounded window verification.`,
          pageNumber: ordinal + 1,
        })),
      });
    }, 60_000);

    afterAll(async () => {
      if (dbService && createdUserIds.length > 0) {
        const db = dbService.getDb();
        await db.delete(documents).where(inArray(documents.ownerUserId, createdUserIds));
        await db
          .delete(knowledgeSpaces)
          .where(inArray(knowledgeSpaces.ownerUserId, createdUserIds));
        await db.delete(quotaBalances).where(inArray(quotaBalances.ownerUserId, createdUserIds));
        await db.delete(userProfiles).where(inArray(userProfiles.userId, createdUserIds));
        await db.delete(user).where(inArray(user.id, createdUserIds));
      }
      if (app) {
        await app.close();
      }
      for (const [k, v] of Object.entries(previousEnv)) {
        if (v === undefined) {
          delete process.env[k];
        } else {
          process.env[k] = v;
        }
      }
    }, 30_000);

    it('runs bilingual hybrid & exact search with Arabic diacritic highlighting, AND filters, and status isolation', async () => {
      // 1. Arabic unvocalized query against vocalized PDF book
      const arRes = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userA.cookie },
        body: JSON.stringify({
          query: 'معرفه التاريخ في الاسلام',
          mode: 'exact',
          filters: { formats: ['book'] },
        }),
      });
      expect(arRes.status).toBe(200);
      const arBody = (await arRes.json()) as SearchSpaceResponse;
      expect(arBody.queryModeUsed).toBe('exact');
      expect(arBody.degradedToExact).toBe(false);
      expect(arBody.indexedDocumentCount).toBe(3);
      expect(arBody.processingDocumentCount).toBe(1);
      expect(arBody.results.some((r) => r.documentId === bookDocId)).toBe(true);
      const arHit = arBody.results.find((r) => r.documentId === bookDocId)!;
      expect(arHit.documentFormat).toBe('pdf');
      expect(arHit.chapterTitle).toBe('الفصل الثاني');
      expect(arHit.pageNumber).toBe(42);
      expect(arHit.pageEnd).toBe(43);
      expect(arHit.highlights.length).toBeGreaterThan(0);

      // 2. English hybrid search excludes processingDocId and respects formats=['note'] AND documentIds
      const enRes = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userA.cookie },
        body: JSON.stringify({
          query: 'spaced repetition active retrieval',
          mode: 'hybrid',
          filters: { formats: ['note'], documentIds: [noteDocId, processingDocId] },
        }),
      });
      expect(enRes.status).toBe(200);
      const enBody = (await enRes.json()) as SearchSpaceResponse;
      expect(enBody.results.every((r) => r.documentId !== processingDocId)).toBe(true);
      expect(enBody.results.some((r) => r.documentId === noteDocId)).toBe(true);
    });

    it('allows read-only search on archived spaces and returns 404 SPACE_NOT_FOUND for cross-tenant callers', async () => {
      const archivedRes = await fetch(`${baseUrl}/v1/spaces/${archivedSpaceId}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userA.cookie },
        body: JSON.stringify({ query: 'historical cycles', mode: 'exact' }),
      });
      expect(archivedRes.status).toBe(200);
      const archivedBody = (await archivedRes.json()) as SearchSpaceResponse;
      expect(archivedBody.totalReturned).toBeGreaterThan(0);

      const crossTenantRes = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userB.cookie },
        body: JSON.stringify({ query: 'spaced repetition', mode: 'hybrid' }),
      });
      expect(crossTenantRes.status).toBe(404);
      const errBody = (await crossTenantRes.json()) as { code: string };
      expect(errBody.code).toBe('SPACE_NOT_FOUND');
    });

    it('returns bounded aroundOrdinal and beforeOrdinal chunk windows and rejects conflicting cursors', async () => {
      const aroundRes = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/documents/${bigDocId}/chunks?aroundOrdinal=15&limit=10`,
        { headers: { Cookie: userA.cookie } },
      );
      expect(aroundRes.status).toBe(200);
      const aroundBody = (await aroundRes.json()) as ListDocumentChunksResponse;
      expect(aroundBody.items.map((i) => i.ordinal)).toEqual([
        10, 11, 12, 13, 14, 15, 16, 17, 18, 19,
      ]);
      expect(aroundBody.hasPrevious).toBe(true);
      expect(aroundBody.prevBeforeOrdinal).toBe(10);
      expect(aroundBody.nextAfterOrdinal).toBe(19);

      const beforeRes = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/documents/${bigDocId}/chunks?beforeOrdinal=10&limit=5`,
        { headers: { Cookie: userA.cookie } },
      );
      expect(beforeRes.status).toBe(200);
      const beforeBody = (await beforeRes.json()) as ListDocumentChunksResponse;
      expect(beforeBody.items.map((i) => i.ordinal)).toEqual([5, 6, 7, 8, 9]);
      expect(beforeBody.hasPrevious).toBe(true);
      expect(beforeBody.prevBeforeOrdinal).toBe(5);
      expect(beforeBody.nextAfterOrdinal).toBe(9);

      const oobRes = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/documents/${bigDocId}/chunks?aroundOrdinal=999&limit=10`,
        { headers: { Cookie: userA.cookie } },
      );
      expect(oobRes.status).toBe(200);
      const oobBody = (await oobRes.json()) as ListDocumentChunksResponse;
      expect(oobBody.items).toEqual([]);
      expect(oobBody.hasPrevious).toBe(true);
      expect(oobBody.prevBeforeOrdinal).toBeNull();
      expect(oobBody.nextAfterOrdinal).toBeNull();

      const badRes = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/documents/${bigDocId}/chunks?aroundOrdinal=10&afterOrdinal=5`,
        { headers: { Cookie: userA.cookie } },
      );
      expect(badRes.status).toBe(400);
    });
  },
);
