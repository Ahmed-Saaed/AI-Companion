/**
 * WHY THIS SUITE RUNS AGAINST REAL POSTGRESQL (pgvector:pg17 / Neon):
 * Verifies live HTTP routes, `title_is_auto = false` on rename, cursor pagination on
 * conversations and saved bookmarks, horizontal privilege isolation (404 non-enumeration),
 * idempotent duplicate bookmarking, live citation hydration with `pageEnd`, and real
 * PostgreSQL `ON DELETE SET NULL` bookmark survival when a conversation is deleted.
 *
 * Run with:
 *   TEST_DATABASE_URL=postgresql://... pnpm --filter @ai-companion/api exec vitest run src/modules/saved/history-and-saved.integration.spec.ts
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  createEntityId,
  normalizeArabicSearchText,
  type CreateSavedItemResponse,
  type ListSavedItemsResponse,
  type SavedItemResponse,
} from '@ai-companion/shared';
import { eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { runMigrations } from '../../infrastructure/database/migrate.js';
import {
  conversations,
  documentChunks,
  documents,
  knowledgeSpaces,
  messageCitations,
  messages,
  quotaBalances,
  savedItems,
  user,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'];

describe.skipIf(!testDatabaseUrl)(
  'Feature 9 (Spec 0008) PostgreSQL integration: conversation history, saved bookmarks, isolation, and ON DELETE SET NULL survival',
  () => {
    let app: NestFastifyApplication;
    let dbService: DatabaseService;
    let baseUrl: string;
    const createdUserIds: string[] = [];
    const previousEnv: Record<string, string | undefined> = {};

    let userA: { userId: string; cookie: string };
    let userB: { userId: string; cookie: string };
    let spaceAId: string;
    let conv1Id: string;
    let conv2Id: string;
    let docId: string;
    let chunkId: string;
    let assistantMsgId: string;
    let msgBookmarkId: string;
    let chunkBookmarkId: string;

    async function signUp(
      name: string,
      email: string,
    ): Promise<{ userId: string; cookie: string }> {
      const res = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, password: 'StrongPassword123!' }),
      });
      expect(res.status).toBe(200);
      const setCookie = res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''];
      const cookie = setCookie
        .map((c) => c.split(';')[0]?.trim() ?? '')
        .filter(Boolean)
        .join('; ');
      const body = (await res.json()) as { user: { id: string } };
      createdUserIds.push(body.user.id);
      return { userId: body.user.id, cookie };
    }

    beforeAll(async () => {
      await runMigrations(testDatabaseUrl!);
      for (const key of [
        'NODE_ENV',
        'ADAPTER_MODE',
        'AI_PROVIDER_MODE',
        'DATABASE_URL',
        'DATABASE_URL_DIRECT',
        'REDIS_URL',
      ]) {
        previousEnv[key] = process.env[key];
      }
      process.env['NODE_ENV'] = 'test';
      process.env['ADAPTER_MODE'] = 'live';
      process.env['AI_PROVIDER_MODE'] = 'stub';
      process.env['DATABASE_URL'] = testDatabaseUrl!;
      process.env['DATABASE_URL_DIRECT'] = testDatabaseUrl!;
      delete process.env['REDIS_URL'];

      const { createApiApplication } = await import('../../main.js');
      app = await createApiApplication();
      await app.listen(0, '127.0.0.1');
      const addr = app.getHttpServer().address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      dbService = app.get(DatabaseService);

      const suffix = randomUUID().slice(0, 8);
      userA = await signUp('Reader A', `saved-int-a-${suffix}@example.com`);
      userB = await signUp('Reader B', `saved-int-b-${suffix}@example.com`);

      const createSpaceRes = await fetch(`${baseUrl}/v1/spaces`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ name: 'Muqaddimah Study' }),
      });
      expect(createSpaceRes.status).toBe(201);
      const { space } = (await createSpaceRes.json()) as { space: { id: string } };
      spaceAId = space.id;

      // Seed one indexed document + chunk for User A
      const db = dbService.getDb();
      docId = createEntityId();
      chunkId = createEntityId();
      const excerpt = 'العصبية هي الرابطة الاجتماعية الأساسية التي تقوم عليها الدول.';
      await db.insert(documents).values({
        id: docId,
        knowledgeSpaceId: spaceAId,
        ownerUserId: userA.userId,
        title: 'المقدمة',
        originalFilename: 'muqaddimah.pdf',
        normalizedFilename: 'muqaddimah.pdf',
        format: 'pdf',
        mimeType: 'application/pdf',
        objectStorageKey: `test/${docId}.pdf`,
        byteSize: 1024,
        contentHash: createHash('sha256').update(docId).digest('hex'),
        language: 'ar',
        status: 'indexed',
      });
      await db.insert(documentChunks).values({
        id: chunkId,
        documentId: docId,
        knowledgeSpaceId: spaceAId,
        ownerUserId: userA.userId,
        ordinal: 0,
        content: excerpt,
        normalizedContent: normalizeArabicSearchText(excerpt),
        tokenCount: 16,
        pageNumber: 42,
        sectionPath: 'الفصل الأول > العصبية',
        metadata: { pageEnd: 43 },
      });
    }, 30_000);

    afterAll(async () => {
      if (createdUserIds.length > 0 && dbService) {
        const db = dbService.getDb();
        await db.delete(savedItems).where(inArray(savedItems.ownerUserId, createdUserIds));
        await db.delete(documents).where(inArray(documents.ownerUserId, createdUserIds));
        await db.delete(conversations).where(inArray(conversations.ownerUserId, createdUserIds));
        await db
          .delete(knowledgeSpaces)
          .where(inArray(knowledgeSpaces.ownerUserId, createdUserIds));
        await db.delete(quotaBalances).where(inArray(quotaBalances.ownerUserId, createdUserIds));
        await db.delete(userProfiles).where(inArray(userProfiles.userId, createdUserIds));
        await db.delete(user).where(inArray(user.id, createdUserIds));
      }
      await app?.close();
      for (const [key, val] of Object.entries(previousEnv)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    }, 30_000);

    it('renames conversations (title_is_auto = false), paginates history, and enforces 404 isolation (covers: AC-2, AC-4)', async () => {
      const c1Res = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/conversations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({}),
      });
      expect(c1Res.status).toBe(201);
      conv1Id = ((await c1Res.json()) as { id: string }).id;

      const c2Res = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/conversations`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ title: 'Second thread' }),
      });
      expect(c2Res.status).toBe(201);
      conv2Id = ((await c2Res.json()) as { id: string }).id;

      // Rename conv1 and confirm title_is_auto flips to false
      const renameRes = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/conversations/${conv1Id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ title: 'مناقشة العصبية' }),
      });
      expect(renameRes.status).toBe(200);
      const renamed = (await renameRes.json()) as { title: string };
      expect(renamed.title).toBe('مناقشة العصبية');

      const [convRow] = await dbService
        .getDb()
        .select({ titleIsAuto: conversations.titleIsAuto })
        .from(conversations)
        .where(eq(conversations.id, conv1Id));
      expect(convRow?.titleIsAuto).toBe(false);

      // Cursor paginate with limit=1
      const page1Res = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/conversations?limit=1`, {
        headers: { cookie: userA.cookie },
      });
      expect(page1Res.status).toBe(200);
      const page1 = (await page1Res.json()) as {
        items: { id: string }[];
        nextCursor: string | null;
      };
      expect(page1.items).toHaveLength(1);
      expect(page1.nextCursor).not.toBeNull();

      const page2Res = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/conversations?limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        { headers: { cookie: userA.cookie } },
      );
      expect(page2Res.status).toBe(200);
      const page2 = (await page2Res.json()) as { items: { id: string }[] };
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0]!.id).not.toBe(page1.items[0]!.id);

      // User B cannot rename or delete User A's conversation
      const foreignRename = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/conversations/${conv1Id}`,
        {
          method: 'PATCH',
          headers: { 'content-type': 'application/json', cookie: userB.cookie },
          body: JSON.stringify({ title: 'Hijack' }),
        },
      );
      expect(foreignRename.status).toBe(404);

      const foreignDelete = await fetch(
        `${baseUrl}/v1/spaces/${spaceAId}/conversations/${conv2Id}`,
        {
          method: 'DELETE',
          headers: { cookie: userB.cookie },
        },
      );
      expect(foreignDelete.status).toBe(404);
    }, 30_000);

    it('creates, deduplicates, hydrates citations, paginates, edits, and isolates saved bookmarks (covers: AC-3, AC-5)', async () => {
      const db = dbService.getDb();
      assistantMsgId = createEntityId();
      await db.insert(messages).values({
        id: assistantMsgId,
        conversationId: conv1Id,
        ownerUserId: userA.userId,
        role: 'assistant',
        content: 'تشرح المقدمة أن العصبية هي المحرك الأساسي لقيام الدول [1].',
        status: 'completed',
        groundingStatus: 'grounded',
      });
      await db.insert(messageCitations).values({
        id: createEntityId(),
        ownerUserId: userA.userId,
        assistantMessageId: assistantMsgId,
        documentId: docId,
        chunkId,
        rank: 1,
        relevanceScore: 0.92,
      });

      // Save from assistant message
      const saveMsgRes = await fetch(`${baseUrl}/v1/saved-items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({
          sourceMessageId: assistantMsgId,
          userNote: 'ملاحظة أولى',
        }),
      });
      expect(saveMsgRes.status).toBe(201);
      const saveMsgBody = (await saveMsgRes.json()) as CreateSavedItemResponse;
      expect(saveMsgBody.alreadySaved).toBe(false);
      expect(saveMsgBody.savedItem.sourceType).toBe('message');
      expect(saveMsgBody.savedItem.sourceAvailable).toBe(true);
      expect(saveMsgBody.savedItem.sourceConversationId).toBe(conv1Id);
      expect(saveMsgBody.savedItem.citations).toHaveLength(1);
      expect(saveMsgBody.savedItem.citations[0]).toMatchObject({
        documentTitle: 'المقدمة',
        pageNumber: 42,
        pageEnd: 43,
      });
      msgBookmarkId = saveMsgBody.savedItem.id;

      // Re-saving same message is idempotent and updates note
      const resavedRes = await fetch(`${baseUrl}/v1/saved-items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({
          sourceMessageId: assistantMsgId,
          userNote: 'ملاحظة محدثة',
        }),
      });
      expect(resavedRes.status).toBe(201);
      const resavedBody = (await resavedRes.json()) as CreateSavedItemResponse;
      expect(resavedBody.alreadySaved).toBe(true);
      expect(resavedBody.savedItem.id).toBe(msgBookmarkId);
      expect(resavedBody.savedItem.userNote).toBe('ملاحظة محدثة');

      // Save from document chunk
      const saveChunkRes = await fetch(`${baseUrl}/v1/saved-items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ sourceChunkId: chunkId }),
      });
      expect(saveChunkRes.status).toBe(201);
      const saveChunkBody = (await saveChunkRes.json()) as CreateSavedItemResponse;
      expect(saveChunkBody.savedItem.sourceType).toBe('chunk');
      expect(saveChunkBody.savedItem.sourceDocumentTitle).toBe('المقدمة');
      expect(saveChunkBody.savedItem.sourcePageNumber).toBe(42);
      expect(saveChunkBody.savedItem.sourcePageEnd).toBe(43);
      chunkBookmarkId = saveChunkBody.savedItem.id;

      // Cursor paginate saved items with limit=1 and spaceId filter
      const listPage1Res = await fetch(`${baseUrl}/v1/saved-items?spaceId=${spaceAId}&limit=1`, {
        headers: { cookie: userA.cookie },
      });
      expect(listPage1Res.status).toBe(200);
      const listPage1 = (await listPage1Res.json()) as ListSavedItemsResponse;
      expect(listPage1.items).toHaveLength(1);
      expect(listPage1.nextCursor).not.toBeNull();

      const listPage2Res = await fetch(
        `${baseUrl}/v1/saved-items?spaceId=${spaceAId}&limit=1&cursor=${encodeURIComponent(listPage1.nextCursor!)}`,
        { headers: { cookie: userA.cookie } },
      );
      expect(listPage2Res.status).toBe(200);
      const listPage2 = (await listPage2Res.json()) as ListSavedItemsResponse;
      expect(listPage2.items).toHaveLength(1);
      expect(listPage2.items[0]!.id).not.toBe(listPage1.items[0]!.id);

      // Update bookmark title & note
      const patchRes = await fetch(`${baseUrl}/v1/saved-items/${chunkBookmarkId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: userA.cookie },
        body: JSON.stringify({ title: 'تعريف العصبية', userNote: 'للمراجعة الأسبوعية' }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as SavedItemResponse;
      expect(patchBody.savedItem.title).toBe('تعريف العصبية');
      expect(patchBody.savedItem.userNote).toBe('للمراجعة الأسبوعية');

      // Cross-tenant isolation: User B gets 404 on every saved-item route
      const foreignCreateMsg = await fetch(`${baseUrl}/v1/saved-items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userB.cookie },
        body: JSON.stringify({ sourceMessageId: assistantMsgId }),
      });
      expect(foreignCreateMsg.status).toBe(404);

      const foreignCreateChunk = await fetch(`${baseUrl}/v1/saved-items`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: userB.cookie },
        body: JSON.stringify({ sourceChunkId: chunkId }),
      });
      expect(foreignCreateChunk.status).toBe(404);

      const foreignPatch = await fetch(`${baseUrl}/v1/saved-items/${msgBookmarkId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: userB.cookie },
        body: JSON.stringify({ title: 'Steal' }),
      });
      expect(foreignPatch.status).toBe(404);

      const foreignDelete = await fetch(`${baseUrl}/v1/saved-items/${msgBookmarkId}`, {
        method: 'DELETE',
        headers: { cookie: userB.cookie },
      });
      expect(foreignDelete.status).toBe(404);
    }, 30_000);

    it('preserves bookmarks via ON DELETE SET NULL when a conversation is deleted, then allows deleting the bookmark (covers: AC-2, AC-3, AC-5)', async () => {
      const delConvRes = await fetch(`${baseUrl}/v1/spaces/${spaceAId}/conversations/${conv1Id}`, {
        method: 'DELETE',
        headers: { cookie: userA.cookie },
      });
      expect(delConvRes.status).toBe(200);
      expect(await delConvRes.json()).toEqual({ conversationId: conv1Id, deleted: true });

      // Saved bookmark survives as detached with sourceAvailable: false
      const listRes = await fetch(`${baseUrl}/v1/saved-items`, {
        headers: { cookie: userA.cookie },
      });
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as ListSavedItemsResponse;
      const survived = listBody.items.find((item) => item.id === msgBookmarkId);
      expect(survived).toBeDefined();
      expect(survived!.sourceType).toBe('detached');
      expect(survived!.sourceAvailable).toBe(false);
      expect(survived!.sourceMessageId).toBeNull();
      expect(survived!.excerptMarkdown).toContain('العصبية');
      expect(survived!.userNote).toBe('ملاحظة محدثة');

      // Deleting the bookmark succeeds and second delete returns 404
      const delBookmarkRes = await fetch(`${baseUrl}/v1/saved-items/${msgBookmarkId}`, {
        method: 'DELETE',
        headers: { cookie: userA.cookie },
      });
      expect(delBookmarkRes.status).toBe(200);
      expect(await delBookmarkRes.json()).toEqual({ savedItemId: msgBookmarkId, deleted: true });

      const repeatDeleteRes = await fetch(`${baseUrl}/v1/saved-items/${msgBookmarkId}`, {
        method: 'DELETE',
        headers: { cookie: userA.cookie },
      });
      expect(repeatDeleteRes.status).toBe(404);
    }, 30_000);
  },
);
