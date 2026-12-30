/**
 * WHY UsersService QUERIES user, user_profiles, AND quota_balances TOGETHER:
 * Mobile Account Settings renders display name, email, activeQuotaMode, preferredLanguage,
 * and storage usage from one GET /v1/me round trip, and PATCH /v1/me updates both
 * user.name and user_profiles.preferred_language atomically inside one transaction.
 */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { meResponseSchema, type MeResponse, type UpdateMeRequest } from '@ai-companion/shared';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { quotaBalances, user, userProfiles } from '../../infrastructure/database/schema/index.js';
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
}
