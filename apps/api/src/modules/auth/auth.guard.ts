/**
 * WHY AuthGuard IS REGISTERED GLOBALLY BEFORE ThrottlerGuard:
 * 1. Fail-closed by default: every /v1/* route requires a valid Better Auth session unless
 *    explicitly marked @Public() (such as /health and /ready).
 * 2. Running AuthGuard before ThrottlerGuard lets throttling key authenticated requests by
 *    verified userId rather than only IP address (crucial behind shared mobile carrier NATs).
 * 3. Checking user_profiles.deleting_at directly in PostgreSQL (never cached in Redis)
 *    guarantees that an account entering Slice 5 deletion is blocked immediately with
 *    HTTP 403 ACCOUNT_DELETING across all devices.
 */
import {
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { IS_PUBLIC_ROUTE_KEY } from '../../common/decorators/public.decorator.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { userProfiles } from '../../infrastructure/database/schema/index.js';
import { BetterAuthService } from './better-auth.service.js';
import type { RequestWithAuthUser } from './current-user.decorator.js';
import {
  resolvePreferredLanguageFromHeaders,
  UserProvisioningService,
} from './user-provisioning.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly betterAuthService: BetterAuthService,
    private readonly databaseService: DatabaseService,
    private readonly userProvisioning: UserProvisioningService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_ROUTE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    if (!this.betterAuthService.isEnabled()) {
      throw new ServiceUnavailableException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Authenticated endpoints are unavailable in ADAPTER_MODE=stub',
      });
    }

    const request = context.switchToHttp().getRequest<RequestWithAuthUser>();
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (value === undefined) {
        continue;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          headers.append(key, item);
        }
      } else {
        headers.set(key, value);
      }
    }

    const sessionResult = await this.betterAuthService.getSessionFromHeaders(headers);
    if (!sessionResult) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Valid session required',
      });
    }

    const db = this.databaseService.getDb();
    let [profile] = await db
      .select({ deletingAt: userProfiles.deletingAt })
      .from(userProfiles)
      .where(eq(userProfiles.userId, sessionResult.user.id))
      .limit(1);

    if (!profile) {
      await this.userProvisioning.ensureUserInitialized(
        sessionResult.user.id,
        resolvePreferredLanguageFromHeaders(headers),
      );
      [profile] = await db
        .select({ deletingAt: userProfiles.deletingAt })
        .from(userProfiles)
        .where(eq(userProfiles.userId, sessionResult.user.id))
        .limit(1);
    }

    if (profile?.deletingAt) {
      throw new ForbiddenException({
        code: 'ACCOUNT_DELETING',
        message: 'This account is scheduled for deletion and can no longer access resources',
      });
    }

    request.currentUser = {
      userId: sessionResult.user.id,
      email: sessionResult.user.email,
      name: sessionResult.user.name,
      sessionId: sessionResult.session.id,
    };

    return true;
  }
}
