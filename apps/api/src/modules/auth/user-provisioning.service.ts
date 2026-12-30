/**
 * WHY UserProvisioningService USES ONE ATOMIC TRANSACTION WITH ON CONFLICT DO NOTHING:
 * Every Better Auth signup triggers databaseHooks.user.create.after to create the user's
 * 1:1 user_profiles and quota_balances rows. If a transient crash ever interrupted that
 * hook after user creation, AuthGuard or UsersService calls ensureUserInitialized() as an
 * idempotent single-transaction fallback so a signed-in user never hits missing profile
 * or quota rows.
 */
import { Injectable } from '@nestjs/common';
import { SYSTEM_LIMITS, type SupportedUiLanguage } from '@ai-companion/shared';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { quotaBalances, userProfiles } from '../../infrastructure/database/schema/index.js';

export function resolvePreferredLanguageFromHeaders(
  headers?: Headers | Record<string, string | string[] | undefined>,
): SupportedUiLanguage {
  if (!headers) {
    return 'en';
  }

  const readHeader = (name: string): string | undefined => {
    if (headers instanceof Headers) {
      return headers.get(name) ?? undefined;
    }
    const raw = headers[name] ?? headers[name.toLowerCase()];
    return Array.isArray(raw) ? raw[0] : raw;
  };

  const explicitLang = readHeader('x-app-language')?.trim().toLowerCase();
  if (explicitLang === 'ar') {
    return 'ar';
  }
  if (explicitLang === 'en') {
    return 'en';
  }

  const acceptLang = readHeader('accept-language')?.trim().toLowerCase();
  if (acceptLang?.startsWith('ar')) {
    return 'ar';
  }

  return 'en';
}

@Injectable()
export class UserProvisioningService {
  constructor(private readonly databaseService: DatabaseService) {}

  async ensureUserInitialized(
    userId: string,
    preferredLanguage: SupportedUiLanguage = 'en',
  ): Promise<void> {
    await this.databaseService.withTransaction(async (tx) => {
      await tx
        .insert(userProfiles)
        .values({
          userId,
          preferredLanguage,
          activeQuotaMode: 'byok',
        })
        .onConflictDoNothing({ target: userProfiles.userId });

      await tx
        .insert(quotaBalances)
        .values({
          ownerUserId: userId,
          managedMicroUsdRemaining: 0,
          managedMicroUsdReserved: 0,
          managedMicroUsdSpent: 0,
          storageBytesUsed: 0,
          storageBytesLimit: SYSTEM_LIMITS.freeByokStorageCapBytes,
        })
        .onConflictDoNothing({ target: quotaBalances.ownerUserId });
    });
  }
}
