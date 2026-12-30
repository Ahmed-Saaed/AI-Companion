/**
 * WHY @CurrentUser() READS ONLY FROM AuthGuard-VERIFIED REQUEST CONTEXT:
 * Controllers never accept userId or ownerUserId from HTTP bodies, params, or headers.
 * Extracting the verified AuthenticatedUser set by global AuthGuard guarantees every
 * domain service operates strictly on the authenticated caller's tenant boundary.
 */
import { createParamDecorator, UnauthorizedException, type ExecutionContext } from '@nestjs/common';

export interface AuthenticatedUser {
  readonly userId: string;
  readonly email: string;
  readonly name: string;
  readonly sessionId: string;
}

export interface RequestWithAuthUser {
  currentUser?: AuthenticatedUser;
  headers: Record<string, string | string[] | undefined>;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest<RequestWithAuthUser>();
    if (!request.currentUser) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Authentication required',
      });
    }
    return request.currentUser;
  },
);
