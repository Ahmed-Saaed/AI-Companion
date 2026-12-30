/**
 * WHY THIS INTEGRATION SUITE RUNS AGAINST REAL POSTGRESQL (pgvector:pg17 / Neon):
 * Horizontal privilege isolation, SELECT ... FOR UPDATE concurrent space quota locking,
 * Better Auth Drizzle adapter session revocation, microsecond cursor pagination, and
 * uncached deleting_at blocking cannot be proved with mocked repositories.
 *
 * Run with:
 *   TEST_DATABASE_URL=postgresql://... pnpm --filter @ai-companion/api test
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  apiErrorEnvelopeSchema,
  listSpacesResponseSchema,
  meResponseSchema,
  spaceResponseSchema,
  SYSTEM_LIMITS,
} from '@ai-companion/shared';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { runMigrations } from '../../infrastructure/database/migrate.js';
import {
  knowledgeSpaces,
  quotaBalances,
  user,
  userApiKeys,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';
import {
  EMAIL_SENDER_PORT,
  type EmailSenderPort,
  type SendPasswordResetEmailInput,
} from '../../infrastructure/ports/index.js';

const testDatabaseUrl = process.env['TEST_DATABASE_URL'];

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  if (!setCookieHeader) {
    return '';
  }
  const cookies = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  return cookies
    .map((entry) => entry.split(';')[0]?.trim() ?? '')
    .filter((pair) => pair.length > 0)
    .join('; ');
}

describe.skipIf(!testDatabaseUrl)(
  'Feature 5 (Spec 0004) PostgreSQL integration: Better Auth, AuthGuard, and Private Spaces',
  () => {
    let app: NestFastifyApplication;
    let dbService: DatabaseService;
    const sentEmails: SendPasswordResetEmailInput[] = [];
    const createdUserIds: string[] = [];

    const previousEnv: Record<string, string | undefined> = {};

    beforeAll(async () => {
      await runMigrations(testDatabaseUrl!);

      for (const key of ['NODE_ENV', 'ADAPTER_MODE', 'DATABASE_URL', 'DATABASE_URL_DIRECT']) {
        previousEnv[key] = process.env[key];
      }
      process.env['NODE_ENV'] = 'test';
      process.env['ADAPTER_MODE'] = 'live';
      process.env['DATABASE_URL'] = testDatabaseUrl!;
      process.env['DATABASE_URL_DIRECT'] = testDatabaseUrl!;

      // Dynamically import main.js AFTER setting live env vars so ConfigModule.forRoot()
      // evaluates with ADAPTER_MODE=live and the test PostgreSQL URL.
      const { createApiApplication } = await import('../../main.js');
      app = await createApiApplication();
      const emailPort = app.get<EmailSenderPort>(EMAIL_SENDER_PORT);
      const originalSend = emailPort.sendPasswordReset.bind(emailPort);
      emailPort.sendPasswordReset = async (input: SendPasswordResetEmailInput) => {
        sentEmails.push(input);
        await originalSend(input);
      };

      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      dbService = app.get(DatabaseService);
    });

    afterAll(async () => {
      if (dbService && createdUserIds.length > 0) {
        const db = dbService.getDb();
        for (const uid of createdUserIds) {
          await db.delete(knowledgeSpaces).where(eq(knowledgeSpaces.ownerUserId, uid));
          await db.delete(userApiKeys).where(eq(userApiKeys.ownerUserId, uid));
          await db.delete(quotaBalances).where(eq(quotaBalances.ownerUserId, uid));
          await db.delete(userProfiles).where(eq(userProfiles.userId, uid));
          await db.delete(user).where(eq(user.id, uid));
        }
      }

      if (app) {
        await app.close();
      }
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    });

    let nextClientIpOctet = 10;

    async function signUpUser(params: {
      name: string;
      email: string;
      password: string;
      language?: 'en' | 'ar';
      remoteAddress?: string;
    }): Promise<{ userId: string; cookie: string; remoteAddress: string }> {
      const remoteAddress = params.remoteAddress ?? `10.0.1.${nextClientIpOctet++}`;
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-up/email',
        remoteAddress,
        headers: {
          'content-type': 'application/json',
          ...(params.language ? { 'x-app-language': params.language } : {}),
        },
        payload: JSON.stringify({
          name: params.name,
          email: params.email,
          password: params.password,
        }),
      });

      expect(response.statusCode).toBe(200);
      const body = response.json() as { user: { id: string } };
      createdUserIds.push(body.user.id);
      const cookie = extractCookieHeader(response.headers['set-cookie']);
      expect(cookie.length).toBeGreaterThan(0);
      return { userId: body.user.id, cookie, remoteAddress };
    }

    it('provisions user_profiles + quota_balances atomically on signup, serves /v1/me, and supports full space CRUD with cursor pagination (AC-2, AC-3, AC-5)', async () => {
      const stamp = Date.now();
      const userA = await signUpUser({
        name: '  Amina Reader  ',
        email: `amina-${stamp}@example.com`,
        password: 'StrongPassword123!',
        language: 'ar',
      });

      // GET /v1/me verifies atomic user_profiles + quota_balances provisioning
      const meRes = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: userA.cookie },
      });
      expect(meRes.statusCode).toBe(200);
      const me = meResponseSchema.parse(meRes.json());
      expect(me.user.name).toBe('Amina Reader');
      expect(me.profile.preferredLanguage).toBe('ar');
      expect(me.profile.activeQuotaMode).toBe('byok');
      expect(me.quota.storageBytesLimit).toBe(SYSTEM_LIMITS.freeByokStorageCapBytes);

      // PATCH /v1/me updates name and preferredLanguage
      const patchMeRes = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'أمينة القارئة', preferredLanguage: 'en' }),
      });
      expect(patchMeRes.statusCode).toBe(200);
      expect(meResponseSchema.parse(patchMeRes.json()).user.name).toBe('أمينة القارئة');

      // Create two spaces with duplicate names allowed and automatic OpenAI default
      const s1Res = await app.inject({
        method: 'POST',
        url: '/v1/spaces',
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'Philosophy', description: 'Stoics' }),
      });
      expect(s1Res.statusCode).toBe(201);
      const s1 = spaceResponseSchema.parse(s1Res.json()).space;
      expect(s1.embeddingProvider).toBe('openai');
      expect(s1.embeddingModel).toBe('text-embedding-3-small');
      expect(s1.reindexStatus).toBe('idle');

      const s2Res = await app.inject({
        method: 'POST',
        url: '/v1/spaces',
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'Philosophy' }),
      });
      expect(s2Res.statusCode).toBe(201);
      const s2 = spaceResponseSchema.parse(s2Res.json()).space;

      // Cursor pagination with limit=1 returns page 1 + nextCursor, then page 2
      const page1Res = await app.inject({
        method: 'GET',
        url: '/v1/spaces?status=active&limit=1',
        headers: { cookie: userA.cookie },
      });
      expect(page1Res.statusCode).toBe(200);
      const page1 = listSpacesResponseSchema.parse(page1Res.json());
      expect(page1.items).toHaveLength(1);
      expect(page1.nextCursor).not.toBeNull();
      expect(page1.activeCount).toBe(2);

      const page2Res = await app.inject({
        method: 'GET',
        url: `/v1/spaces?status=active&limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
        headers: { cookie: userA.cookie },
      });
      expect(page2Res.statusCode).toBe(200);
      const page2 = listSpacesResponseSchema.parse(page2Res.json());
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0]?.id).not.toBe(page1.items[0]?.id);

      // Rename + normalize empty description to null
      const renameRes = await app.inject({
        method: 'PATCH',
        url: `/v1/spaces/${s1.id}`,
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'Classical Philosophy', description: '   ' }),
      });
      expect(renameRes.statusCode).toBe(200);
      const renamed = spaceResponseSchema.parse(renameRes.json()).space;
      expect(renamed.name).toBe('Classical Philosophy');
      expect(renamed.description).toBeNull();

      // Archive (200) and idempotent Restore (200)
      const archiveRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${s2.id}/archive`,
        headers: { cookie: userA.cookie },
      });
      expect(archiveRes.statusCode).toBe(200);
      expect(spaceResponseSchema.parse(archiveRes.json()).space.archivedAt).not.toBeNull();

      const restoreRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${s2.id}/restore`,
        headers: { cookie: userA.cookie },
      });
      expect(restoreRes.statusCode).toBe(200);
      expect(spaceResponseSchema.parse(restoreRes.json()).space.archivedAt).toBeNull();
    }, 30_000);

    it('enforces horizontal privilege isolation with 404 SPACE_NOT_FOUND across two real users (AC-5, AC-9)', async () => {
      const stamp = Date.now();
      const userA = await signUpUser({
        name: 'Owner A',
        email: `owner-a-${stamp}@example.com`,
        password: 'StrongPassword123!',
      });
      const userB = await signUpUser({
        name: 'Intruder B',
        email: `intruder-b-${stamp}@example.com`,
        password: 'StrongPassword123!',
      });

      const createdRes = await app.inject({
        method: 'POST',
        url: '/v1/spaces',
        headers: { cookie: userA.cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'Private Journal' }),
      });
      expect(createdRes.statusCode).toBe(201);
      const spaceId = spaceResponseSchema.parse(createdRes.json()).space.id;

      // User B must receive 404 SPACE_NOT_FOUND (never 403) on GET, PATCH, archive, restore
      const getRes = await app.inject({
        method: 'GET',
        url: `/v1/spaces/${spaceId}`,
        headers: { cookie: userB.cookie },
      });
      expect(getRes.statusCode).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(getRes.json()).code).toBe('SPACE_NOT_FOUND');

      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/v1/spaces/${spaceId}`,
        headers: { cookie: userB.cookie, 'content-type': 'application/json' },
        payload: JSON.stringify({ name: 'Hacked' }),
      });
      expect(patchRes.statusCode).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(patchRes.json()).code).toBe('SPACE_NOT_FOUND');

      const archiveRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${spaceId}/archive`,
        headers: { cookie: userB.cookie },
      });
      expect(archiveRes.statusCode).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(archiveRes.json()).code).toBe('SPACE_NOT_FOUND');

      const restoreRes = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${spaceId}/restore`,
        headers: { cookie: userB.cookie },
      });
      expect(restoreRes.statusCode).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(restoreRes.json()).code).toBe('SPACE_NOT_FOUND');

      // Verify User A's space is completely untouched
      const verifyOwnerRes = await app.inject({
        method: 'GET',
        url: `/v1/spaces/${spaceId}`,
        headers: { cookie: userA.cookie },
      });
      expect(verifyOwnerRes.statusCode).toBe(200);
      expect(spaceResponseSchema.parse(verifyOwnerRes.json()).space.name).toBe('Private Journal');
    }, 30_000);

    it('enforces the 20 active space cap atomically under parallel POST /v1/spaces race and keeps restore idempotent at 20/20 (AC-5, AC-9)', async () => {
      const stamp = Date.now();
      const userC = await signUpUser({
        name: 'Race Tester',
        email: `race-${stamp}@example.com`,
        password: 'StrongPassword123!',
      });

      let firstSpaceId = '';
      for (let i = 0; i < 19; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/spaces',
          headers: { cookie: userC.cookie, 'content-type': 'application/json' },
          payload: JSON.stringify({ name: `Space ${i + 1}` }),
        });
        expect(res.statusCode).toBe(201);
        if (i === 0) {
          firstSpaceId = spaceResponseSchema.parse(res.json()).space.id;
        }
      }

      // Fire two concurrent POST /v1/spaces requests when at 19/20
      const [res1, res2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/v1/spaces',
          headers: { cookie: userC.cookie, 'content-type': 'application/json' },
          payload: JSON.stringify({ name: 'Concurrent A' }),
        }),
        app.inject({
          method: 'POST',
          url: '/v1/spaces',
          headers: { cookie: userC.cookie, 'content-type': 'application/json' },
          payload: JSON.stringify({ name: 'Concurrent B' }),
        }),
      ]);

      const statuses = [res1.statusCode, res2.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      const failedRes = res1.statusCode === 409 ? res1 : res2;
      expect(apiErrorEnvelopeSchema.parse(failedRes.json()).code).toBe('SPACE_LIMIT_REACHED');

      // Retrying restore on an already active space at 20/20 must stay idempotent (200 OK)
      const idempotentRestore = await app.inject({
        method: 'POST',
        url: `/v1/spaces/${firstSpaceId}/restore`,
        headers: { cookie: userC.cookie },
      });
      expect(idempotentRestore.statusCode).toBe(200);
    }, 30_000);

    it('blocks deleting accounts with 403 ACCOUNT_DELETING and revokes all sessions immediately (AC-2, AC-4, AC-9)', async () => {
      const stamp = Date.now();
      const userD = await signUpUser({
        name: 'Deleting User',
        email: `deleting-${stamp}@example.com`,
        password: 'StrongPassword123!',
      });

      await dbService
        .getDb()
        .update(userProfiles)
        .set({ deletingAt: new Date() })
        .where(eq(userProfiles.userId, userD.userId));

      const blockedRes = await app.inject({
        method: 'GET',
        url: '/v1/spaces',
        headers: { cookie: userD.cookie },
      });
      expect(blockedRes.statusCode).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(blockedRes.json()).code).toBe('ACCOUNT_DELETING');

      // Clear deletingAt and verify revoke-sessions invalidates session immediately
      await dbService
        .getDb()
        .update(userProfiles)
        .set({ deletingAt: null })
        .where(eq(userProfiles.userId, userD.userId));

      const revokeRes = await app.inject({
        method: 'POST',
        url: '/api/auth/revoke-sessions',
        headers: { cookie: userD.cookie },
      });
      expect(revokeRes.statusCode).toBe(200);

      const afterRevokeRes = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { cookie: userD.cookie },
      });
      expect(afterRevokeRes.statusCode).toBe(401);
    }, 30_000);

    it('supports password reset dispatch and enforces sign-in rate limits (AC-2, AC-6, AC-9)', async () => {
      const stamp = Date.now();
      const email = `reset-${stamp}@example.com`;
      await signUpUser({
        name: 'Reset User',
        email,
        password: 'OldPassword123!',
      });

      const resetReqKnown = await app.inject({
        method: 'POST',
        url: '/api/auth/request-password-reset',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          email,
          redirectTo: 'ai-companion://reset-password',
        }),
      });
      expect(resetReqKnown.statusCode).toBe(200);

      const resetReqUnknown = await app.inject({
        method: 'POST',
        url: '/api/auth/request-password-reset',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          email: `unknown-${stamp}@example.com`,
          redirectTo: 'ai-companion://reset-password',
        }),
      });
      expect(resetReqUnknown.statusCode).toBe(200);

      // Give async email dispatch a tick
      await new Promise((resolve) => setTimeout(resolve, 100));
      const dispatched = sentEmails.find((e) => e.toEmail === email);
      expect(dispatched).toBeDefined();
      const parsedResetUrl = new URL(dispatched!.resetUrl);
      expect(parsedResetUrl.pathname).toMatch(/^\/api\/auth\/reset-password\/[^/]+$/);
      expect(parsedResetUrl.searchParams.get('callbackURL')).toBe('ai-companion://reset-password');

      // Exceed 5 sign-in attempts within 60s -> HTTP 429
      let rateLimited = false;
      for (let attempt = 0; attempt < 7; attempt += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/sign-in/email',
          remoteAddress: '10.0.2.99',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({
            email,
            password: 'WrongPassword999!',
          }),
        });
        if (res.statusCode === 429) {
          rateLimited = true;
          break;
        }
      }
      expect(rateLimited).toBe(true);
    }, 30_000);
  },
);
