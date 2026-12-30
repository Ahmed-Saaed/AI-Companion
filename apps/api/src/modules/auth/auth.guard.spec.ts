import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../../infrastructure/database/database.service.js';
import { AuthGuard } from './auth.guard.js';
import type { BetterAuthService } from './better-auth.service.js';
import type { RequestWithAuthUser } from './current-user.decorator.js';
import type { UserProvisioningService } from './user-provisioning.service.js';

function createExecutionContext(request: RequestWithAuthUser): ExecutionContext {
  return {
    getHandler: () => (() => undefined) as unknown,
    getClass: () => class {} as unknown,
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

function createMockDb(profileRows: Array<{ deletingAt: Date | null }>) {
  let callIndex = 0;
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => {
            const row = profileRows[callIndex];
            callIndex += 1;
            return row ? [row] : [];
          }),
        })),
      })),
    })),
  };
}

describe('AuthGuard global fail-closed security boundary (Spec 0004 AC-3, AC-4)', () => {
  it('allows @Public() routes immediately without touching Better Auth or PostgreSQL', async () => {
    const reflector = {
      getAllAndOverride: vi.fn(() => true),
    } as unknown as Reflector;
    const betterAuth = { isEnabled: vi.fn(() => false) } as unknown as BetterAuthService;
    const dbService = { getDb: vi.fn() } as unknown as DatabaseService;
    const provisioning = { ensureUserInitialized: vi.fn() } as unknown as UserProvisioningService;

    const guard = new AuthGuard(reflector, betterAuth, dbService, provisioning);
    const allowed = await guard.canActivate(createExecutionContext({ headers: {} }));

    expect(allowed).toBe(true);
    expect(betterAuth.isEnabled).not.toHaveBeenCalled();
    expect(dbService.getDb).not.toHaveBeenCalled();
  });

  it('rejects non-public routes with 503 SERVICE_UNAVAILABLE when ADAPTER_MODE=stub (AC-4)', async () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const betterAuth = { isEnabled: vi.fn(() => false) } as unknown as BetterAuthService;
    const dbService = { getDb: vi.fn() } as unknown as DatabaseService;
    const provisioning = { ensureUserInitialized: vi.fn() } as unknown as UserProvisioningService;

    const guard = new AuthGuard(reflector, betterAuth, dbService, provisioning);
    await expect(guard.canActivate(createExecutionContext({ headers: {} }))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('rejects unauthenticated or invalid session cookies with 401 UNAUTHORIZED (AC-4)', async () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const betterAuth = {
      isEnabled: vi.fn(() => true),
      getSessionFromHeaders: vi.fn(async () => null),
    } as unknown as BetterAuthService;
    const dbService = { getDb: vi.fn() } as unknown as DatabaseService;
    const provisioning = { ensureUserInitialized: vi.fn() } as unknown as UserProvisioningService;

    const guard = new AuthGuard(reflector, betterAuth, dbService, provisioning);
    await expect(
      guard.canActivate(createExecutionContext({ headers: { cookie: 'bad=token' } })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects accounts with non-null user_profiles.deleting_at with 403 ACCOUNT_DELETING (AC-4)', async () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const betterAuth = {
      isEnabled: vi.fn(() => true),
      getSessionFromHeaders: vi.fn(async () => ({
        session: { id: 'sess_1', userId: 'usr_1', expiresAt: new Date(Date.now() + 60_000) },
        user: { id: 'usr_1', email: 'a@example.com', name: 'Amina', emailVerified: false },
      })),
    } as unknown as BetterAuthService;
    const mockDb = createMockDb([{ deletingAt: new Date() }]);
    const dbService = { getDb: vi.fn(() => mockDb) } as unknown as DatabaseService;
    const provisioning = { ensureUserInitialized: vi.fn() } as unknown as UserProvisioningService;

    const guard = new AuthGuard(reflector, betterAuth, dbService, provisioning);
    try {
      await guard.canActivate(createExecutionContext({ headers: { cookie: 'valid=1' } }));
      expect.fail('Expected ForbiddenException');
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as ForbiddenException).getResponse()).toMatchObject({
        code: 'ACCOUNT_DELETING',
      });
    }
  });

  it('provisions missing user_profiles via ensureUserInitialized fallback and injects verified @CurrentUser() (AC-3, AC-4)', async () => {
    const reflector = { getAllAndOverride: vi.fn(() => false) } as unknown as Reflector;
    const betterAuth = {
      isEnabled: vi.fn(() => true),
      getSessionFromHeaders: vi.fn(async () => ({
        session: { id: 'sess_ok', userId: 'usr_ok', expiresAt: new Date(Date.now() + 60_000) },
        user: { id: 'usr_ok', email: 'reader@example.com', name: 'Amina', emailVerified: false },
      })),
    } as unknown as BetterAuthService;

    // First select returns empty (missing profile), second select returns active profile
    const mockDb = createMockDb([
      undefined as unknown as { deletingAt: Date | null },
      { deletingAt: null },
    ]);
    const dbService = { getDb: vi.fn(() => mockDb) } as unknown as DatabaseService;
    const provisioning = {
      ensureUserInitialized: vi.fn(async () => undefined),
    } as unknown as UserProvisioningService;

    const request: RequestWithAuthUser = {
      headers: { cookie: 'valid=1', 'x-app-language': 'ar' },
    };
    const guard = new AuthGuard(reflector, betterAuth, dbService, provisioning);
    const allowed = await guard.canActivate(createExecutionContext(request));

    expect(allowed).toBe(true);
    expect(provisioning.ensureUserInitialized).toHaveBeenCalledWith('usr_ok', 'ar');
    expect(request.currentUser).toEqual({
      userId: 'usr_ok',
      email: 'reader@example.com',
      name: 'Amina',
      sessionId: 'sess_ok',
    });
  });
});
