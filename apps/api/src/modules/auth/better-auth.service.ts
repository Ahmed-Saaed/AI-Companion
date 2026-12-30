/**
 * WHY BetterAuthService OWNS THE BETTER AUTH INSTANCE:
 * 1. Hosting Better Auth directly inside apps/api over the Spec 0002 Drizzle tables
 *    avoids running a separate auth service while keeping user, session, account, and
 *    verification rows in the same PostgreSQL database as user_profiles and knowledge_spaces.
 * 2. storeSessionInDatabase: true and cookieCache.enabled: false guarantee Sign Out All
 *    Devices and Slice 5 account deletion revoke access immediately on the next request
 *    while keeping the Expo SecureStore cookie well under the 2048 byte iOS ceiling.
 * 3. Audit events emit only redacted identifiers (never raw email, password, cookie, or
 *    reset tokens) to satisfy GDPR logging hygiene.
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { expo } from '@better-auth/expo';
import { SYSTEM_LIMITS, type SupportedUiLanguage } from '@ai-companion/shared';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { eq } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { ApiEnv } from '../../config/env.schema.js';
import { DRIZZLE_DB, type AppDatabase } from '../../infrastructure/database/database.tokens.js';
import {
  account,
  session,
  user,
  userProfiles,
  verification,
} from '../../infrastructure/database/schema/index.js';
import {
  EMAIL_SENDER_PORT,
  STREAM_BUFFER_PORT,
  type EmailSenderPort,
  type StreamBufferPort,
} from '../../infrastructure/ports/index.js';
import { REDIS_CLIENT } from '../../infrastructure/redis/redis.module.js';
import {
  resolvePreferredLanguageFromHeaders,
  UserProvisioningService,
} from './user-provisioning.service.js';

export interface BetterAuthInstance {
  readonly handler: (request: Request) => Promise<Response>;
  readonly api: {
    getSession(input: { headers: Headers }): Promise<{
      session: { id: string; userId: string; expiresAt: Date | string };
      user: { id: string; email: string; name: string; emailVerified: boolean };
    } | null>;
  };
}

export interface BetterAuthSessionResult {
  readonly session: {
    readonly id: string;
    readonly userId: string;
    readonly expiresAt: Date;
  };
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly name: string;
    readonly emailVerified: boolean;
  };
}

@Injectable()
export class BetterAuthService {
  private readonly logger = new Logger(BetterAuthService.name);
  private readonly auth: BetterAuthInstance | null;

  constructor(
    private readonly config: ConfigService<ApiEnv, true>,
    private readonly userProvisioning: UserProvisioningService,
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    @Optional() @Inject(DRIZZLE_DB) private readonly db: AppDatabase | null,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null,
    @Optional() @Inject(STREAM_BUFFER_PORT) private readonly streamBuffer: StreamBufferPort | null,
  ) {
    const adapterMode = this.config.get('ADAPTER_MODE', { infer: true });
    if (adapterMode === 'stub' || !this.db) {
      this.auth = null;
      return;
    }

    this.auth = this.createBetterAuthInstance(this.db);
  }

  isEnabled(): boolean {
    return this.auth !== null;
  }

  getAuth(): BetterAuthInstance | null {
    return this.auth;
  }

  async getSessionFromHeaders(headers: Headers): Promise<BetterAuthSessionResult | null> {
    if (!this.auth) {
      return null;
    }
    const result = await this.auth.api.getSession({ headers });
    if (!result?.session || !result?.user) {
      return null;
    }
    return {
      session: {
        id: result.session.id,
        userId: result.session.userId,
        expiresAt: new Date(result.session.expiresAt),
      },
      user: {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        emailVerified: result.user.emailVerified,
      },
    };
  }

  private emitSecurityAuditLog(
    event:
      'session.created' | 'session.revoked' | 'session.revoked_all' | 'password.reset_requested',
    payload: {
      readonly userId?: string;
      readonly sessionId?: string;
      readonly ip?: string | null;
      readonly userAgent?: string | null;
    },
  ): void {
    this.logger.log('Auth security audit event', {
      event,
      userId: payload.userId ?? 'unknown',
      sessionId: payload.sessionId,
      ip: payload.ip ?? 'unknown',
      userAgent: payload.userAgent ?? 'unknown',
      timestamp: new Date().toISOString(),
    });
  }

  private buildTrustedOrigins(): string[] {
    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    const scheme = this.config.get('MOBILE_DEEP_LINK_SCHEME', { infer: true });
    const corsOrigins = this.config
      .get('CORS_ALLOWED_ORIGINS', { infer: true })
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0);

    const origins = new Set<string>([...corsOrigins, `${scheme}://*`]);
    if (nodeEnv !== 'production') {
      origins.add('http://10.0.2.2:3000');
      origins.add('http://localhost:3000');
      origins.add('exp://*');
    }

    return Array.from(origins);
  }

  private createBetterAuthInstance(db: AppDatabase): BetterAuthInstance {
    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    const secret = this.config.get('BETTER_AUTH_SECRET', { infer: true });
    const baseURL = this.config.get('BETTER_AUTH_URL', { infer: true });
    const redis = this.redis;

    return betterAuth({
      appName: 'AI Companion',
      secret,
      baseURL,
      basePath: '/api/auth',
      trustedOrigins: this.buildTrustedOrigins(),
      database: drizzleAdapter(db, {
        provider: 'pg',
        schema: {
          user,
          session,
          account,
          verification,
        },
      }),
      ...(redis
        ? {
            secondaryStorage: {
              get: async (key: string) => {
                const value = await redis.get(`better-auth:${key}`);
                return value;
              },
              getAndDelete: async (key: string) => {
                const value = await redis.getdel(`better-auth:${key}`);
                return value;
              },
              increment: async (key: string, ttl: number) => {
                const fullKey = `better-auth:${key}`;
                const count = await redis.incr(fullKey);
                if (count === 1 && ttl > 0) {
                  await redis.expire(fullKey, Math.ceil(ttl));
                }
                return count;
              },
              set: async (key: string, value: string, ttl?: number) => {
                if (typeof ttl === 'number' && ttl > 0) {
                  await redis.set(`better-auth:${key}`, value, 'EX', Math.ceil(ttl));
                } else {
                  await redis.set(`better-auth:${key}`, value);
                }
              },
              delete: async (key: string) => {
                await redis.del(`better-auth:${key}`);
              },
            },
          }
        : {}),
      plugins: [expo()],
      emailAndPassword: {
        enabled: true,
        minPasswordLength: SYSTEM_LIMITS.minPasswordLength,
        maxPasswordLength: SYSTEM_LIMITS.maxPasswordLength,
        requireEmailVerification: false,
        resetPasswordTokenExpiresIn: 3600,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: async ({ user: targetUser, url }, request) => {
          let language: SupportedUiLanguage = resolvePreferredLanguageFromHeaders(request?.headers);
          try {
            const [profile] = await db
              .select({ preferredLanguage: userProfiles.preferredLanguage })
              .from(userProfiles)
              .where(eq(userProfiles.userId, targetUser.id))
              .limit(1);

            if (profile?.preferredLanguage === 'ar' || profile?.preferredLanguage === 'en') {
              language = profile.preferredLanguage;
            }
          } catch (error: unknown) {
            this.logger.warn('Failed to resolve user profile language for reset email', {
              userId: targetUser.id,
              errorName: error instanceof Error ? error.name : 'UnknownError',
            });
          }

          // Dispatch asynchronously so mail latency never leaks email existence via timing
          // and mail provider outages never reject the HTTP response or crash Node.js.
          void this.emailSender
            .sendPasswordReset({
              toEmail: targetUser.email,
              resetUrl: url,
              language,
            })
            .catch((error: unknown) => {
              this.logger.error('Password reset email dispatch failed', {
                userId: targetUser.id,
                errorName: error instanceof Error ? error.name : 'UnknownError',
              });
            });
        },
      },
      session: {
        expiresIn: 60 * 60 * 24 * 30,
        updateAge: 60 * 60 * 24,
        storeSessionInDatabase: true,
        cookieCache: {
          enabled: false,
        },
      },
      rateLimit: {
        enabled: true,
        window: 60,
        max: 60,
        storage: redis ? 'secondary-storage' : 'memory',
        customRules: {
          '/sign-in/email': { window: 60, max: 5 },
          '/sign-up/email': { window: 60, max: 3 },
          '/request-password-reset': { window: 900, max: 3 },
          '/forget-password': { window: 900, max: 3 },
          '/reset-password': { window: 900, max: 5 },
        },
      },
      advanced: {
        useSecureCookies: nodeEnv === 'production',
        defaultCookieAttributes: {
          sameSite: 'lax',
          httpOnly: true,
        },
        disableCSRFCheck: false,
        ipAddress: {
          ipAddressHeaders: ['x-forwarded-for'],
          disableIpTracking: false,
        },
      },
      databaseHooks: {
        user: {
          create: {
            before: async (candidateUser) => {
              const trimmedName = candidateUser.name.trim();
              if (
                trimmedName.length === 0 ||
                trimmedName.length > SYSTEM_LIMITS.maxUserNameLength
              ) {
                throw new APIError('BAD_REQUEST', {
                  message: `Name must be between 1 and ${SYSTEM_LIMITS.maxUserNameLength} characters`,
                });
              }
              return {
                data: {
                  ...candidateUser,
                  name: trimmedName,
                },
              };
            },
            after: async (createdUser, ctx) => {
              const preferredLanguage = resolvePreferredLanguageFromHeaders(ctx?.headers);
              await this.userProvisioning.ensureUserInitialized(createdUser.id, preferredLanguage);
            },
          },
        },
        session: {
          create: {
            after: async (createdSession, ctx) => {
              this.emitSecurityAuditLog('session.created', {
                userId: createdSession.userId,
                sessionId: createdSession.id,
                ip: createdSession.ipAddress ?? ctx?.headers?.get('x-forwarded-for'),
                userAgent: createdSession.userAgent ?? ctx?.headers?.get('user-agent'),
              });
            },
          },
          delete: {
            before: async (deletedSession, ctx) => {
              this.emitSecurityAuditLog('session.revoked', {
                userId: deletedSession.userId,
                sessionId: deletedSession.id,
                ip: deletedSession.ipAddress ?? ctx?.headers?.get('x-forwarded-for'),
                userAgent: deletedSession.userAgent ?? ctx?.headers?.get('user-agent'),
              });
              if (this.streamBuffer) {
                void this.streamBuffer
                  .publishStreamAbort(deletedSession.id, 'session_revoked')
                  .catch(() => undefined);
              }
            },
          },
        },
      },
      hooks: {
        after: createAuthMiddleware(async (ctx) => {
          const ip = ctx.headers?.get('x-forwarded-for');
          const userAgent = ctx.headers?.get('user-agent');
          const activeSession = ctx.context.session;

          if (ctx.path === '/revoke-sessions' && activeSession) {
            this.emitSecurityAuditLog('session.revoked_all', {
              userId: activeSession.user.id,
              sessionId: activeSession.session.id,
              ip,
              userAgent,
            });
            if (this.streamBuffer) {
              void this.streamBuffer
                .publishStreamAbort(activeSession.session.id, 'session_revoked')
                .catch(() => undefined);
            }
          }

          if (ctx.path === '/request-password-reset' || ctx.path === '/forget-password') {
            this.emitSecurityAuditLog('password.reset_requested', {
              ip,
              userAgent,
            });
          }
        }),
      },
    });
  }
}
