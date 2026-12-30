/**
 * WHY UsersService QUERIES user, user_profiles, AND quota_balances TOGETHER:
 * Mobile Account Settings renders display name, email, activeQuotaMode, preferredLanguage,
 * and storage usage from one GET /v1/me round trip, and PATCH /v1/me updates both
 * user.name and user_profiles.preferred_language atomically inside one transaction.
 */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import {
  createEntityId,
  meResponseSchema,
  registerPushTokenResponseSchema,
  unregisterPushTokenResponseSchema,
  type MeResponse,
  type RegisterPushTokenRequest,
  type RegisterPushTokenResponse,
  type UnregisterPushTokenRequest,
  type UnregisterPushTokenResponse,
  type UpdateMeRequest,
} from '@ai-companion/shared';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  pushTokens,
  quotaBalances,
  user,
  userProfiles,
} from '../../infrastructure/database/schema/index.js';
import { UserProvisioningService } from '../auth/user-provisioning.service.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly userProvisioning: UserProvisioningService,
  ) {}

  async getMe(userId: string): Promise<MeResponse> {
    const db = this.databaseService.getDb();

    const loadSnapshot = async () => {
      const [row] = await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          emailVerified: user.emailVerified,
          preferredLanguage: userProfiles.preferredLanguage,
          activeQuotaMode: userProfiles.activeQuotaMode,
          storageBytesUsed: quotaBalances.storageBytesUsed,
          storageBytesLimit: quotaBalances.storageBytesLimit,
          managedMicroUsdRemaining: quotaBalances.managedMicroUsdRemaining,
          bookNotificationsEnabled: sql<boolean>`EXISTS (
            SELECT 1 FROM push_tokens pt
            WHERE pt.owner_user_id = ${user.id}
              AND pt.book_notifications_enabled = true
          )`,
        })
        .from(user)
        .leftJoin(userProfiles, eq(userProfiles.userId, user.id))
        .leftJoin(quotaBalances, eq(quotaBalances.ownerUserId, user.id))
        .where(eq(user.id, userId))
        .limit(1);
      return row;
    };

    let row = await loadSnapshot();
    if (!row) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'Authenticated user no longer exists',
      });
    }

    if (
      row.preferredLanguage === null ||
      row.activeQuotaMode === null ||
      row.storageBytesLimit === null
    ) {
      await this.userProvisioning.ensureUserInitialized(userId, 'en');
      row = await loadSnapshot();
    }

    if (
      !row ||
      row.preferredLanguage === null ||
      row.activeQuotaMode === null ||
      row.storageBytesUsed === null ||
      row.storageBytesLimit === null ||
      row.managedMicroUsdRemaining === null
    ) {
      throw new UnauthorizedException({
        code: 'UNAUTHORIZED',
        message: 'User profile initialization incomplete',
      });
    }

    return meResponseSchema.parse({
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: row.emailVerified,
      },
      profile: {
        preferredLanguage: row.preferredLanguage,
        activeQuotaMode: row.activeQuotaMode,
      },
      quota: {
        storageBytesUsed: row.storageBytesUsed,
        storageBytesLimit: row.storageBytesLimit,
        managedMicroUsdRemaining: row.managedMicroUsdRemaining,
      },
      bookNotificationsEnabled: Boolean(row.bookNotificationsEnabled),
    });
  }

  async updateMe(userId: string, input: UpdateMeRequest): Promise<MeResponse> {
    await this.databaseService.withTransaction(async (tx) => {
      const now = new Date();
      if (input.name !== undefined) {
        await tx.update(user).set({ name: input.name, updatedAt: now }).where(eq(user.id, userId));
      }

      if (input.preferredLanguage !== undefined) {
        await tx
          .update(userProfiles)
          .set({ preferredLanguage: input.preferredLanguage, updatedAt: now })
          .where(eq(userProfiles.userId, userId));
      }
    });

    return this.getMe(userId);
  }

  /**
   * WHY ON CONFLICT (expo_push_token) DO UPDATE REASSIGNS owner_user_id:
   * A physical device token can only belong to the currently signed-in account. If User A
   * signed out offline and User B signs in on the same device, reclaiming the token
   * guarantees User A's private book notifications stop immediately.
   */
  async registerPushToken(
    userId: string,
    input: RegisterPushTokenRequest,
  ): Promise<RegisterPushTokenResponse> {
    const db = this.databaseService.getDb();
    const now = new Date();
    const insertEnabled = input.bookNotificationsEnabled ?? true;

    const [saved] = await db
      .insert(pushTokens)
      .values({
        id: createEntityId(),
        ownerUserId: userId,
        expoPushToken: input.expoPushToken,
        platform: input.platform,
        bookNotificationsEnabled: insertEnabled,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: pushTokens.expoPushToken,
        set: {
          ownerUserId: userId,
          platform: input.platform,
          bookNotificationsEnabled:
            input.bookNotificationsEnabled !== undefined
              ? input.bookNotificationsEnabled
              : sql`${pushTokens.bookNotificationsEnabled}`,
          updatedAt: now,
        },
      })
      .returning({ bookNotificationsEnabled: pushTokens.bookNotificationsEnabled });

    return registerPushTokenResponseSchema.parse({
      registered: true,
      bookNotificationsEnabled: Boolean(saved?.bookNotificationsEnabled ?? insertEnabled),
    });
  }

  async unregisterPushToken(
    userId: string,
    input: UnregisterPushTokenRequest,
  ): Promise<UnregisterPushTokenResponse> {
    const db = this.databaseService.getDb();
    await db
      .delete(pushTokens)
      .where(
        and(eq(pushTokens.ownerUserId, userId), eq(pushTokens.expoPushToken, input.expoPushToken)),
      );
    return unregisterPushTokenResponseSchema.parse({ unregistered: true });
  }
}
