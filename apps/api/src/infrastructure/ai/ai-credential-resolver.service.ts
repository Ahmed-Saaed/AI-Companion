/**
 * WHY SHARED AiCredentialResolverService:
 * Both ChatService (embedding + LLM) and SearchService (embedding only) must resolve
 * BYOK vs managed credentials identically so quota_mode, active BYOK key decryption,
 * and 409 BYOK_KEY_REQUIRED enforcement never drift across features. Keeping this
 * service in @Global() AiProvidersModule avoids circular imports between feature modules.
 */
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AccountQuotaMode, AiProviderId } from '@ai-companion/shared';
import { and, eq } from 'drizzle-orm';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../database/database.service.js';
import { userApiKeys, userProfiles } from '../database/schema/index.js';
import {
  CREDENTIAL_VAULT_PORT,
  type CredentialVaultPort,
  type ResolvedAiCredential,
} from '../ports/index.js';

export function chatModelForProvider(provider: AiProviderId): string {
  return provider === 'google-gemini' ? 'gemini-2.5-flash' : 'gpt-4.1-mini';
}

export interface ResolvedEmbeddingCredentialResult {
  readonly credential: ResolvedAiCredential;
  readonly aiMode: 'stub' | 'live';
}

export interface ResolvedChatAndEmbeddingCredentials {
  readonly embeddingCredential: ResolvedAiCredential;
  readonly chatCredential: ResolvedAiCredential;
  readonly chatModel: string;
}

@Injectable()
export class AiCredentialResolverService {
  constructor(
    private readonly dbService: DatabaseService,
    private readonly config: ConfigService<ApiEnv, true>,
    @Inject(CREDENTIAL_VAULT_PORT) private readonly credentialVault: CredentialVaultPort,
  ) {}

  async resolveEmbeddingCredential(
    ownerUserId: string,
    spaceEmbeddingProvider: AiProviderId,
  ): Promise<ResolvedEmbeddingCredentialResult> {
    const aiMode = this.config.get('AI_PROVIDER_MODE', { infer: true });
    const quotaMode = await this.loadUserQuotaMode(ownerUserId);

    if (aiMode === 'stub') {
      return {
        aiMode,
        credential: {
          quotaMode,
          provider: spaceEmbeddingProvider,
          apiKey: 'stub_non_network_credential',
        },
      };
    }

    const activeKeys = await this.loadActiveByokKeys(ownerUserId);
    const matchingByok = activeKeys.find((k) => k.provider === spaceEmbeddingProvider);

    if (matchingByok) {
      return {
        aiMode,
        credential: await this.decryptByokRow(ownerUserId, matchingByok),
      };
    }

    if (quotaMode === 'managed') {
      const managedKey =
        spaceEmbeddingProvider === 'openai'
          ? this.config.get('OPENAI_API_KEY', { infer: true })
          : this.config.get('GEMINI_API_KEY', { infer: true });
      if (managedKey) {
        return {
          aiMode,
          credential: {
            quotaMode: 'managed',
            provider: spaceEmbeddingProvider,
            apiKey: managedKey,
          },
        };
      }
    }

    throw new ConflictException({
      code: 'BYOK_KEY_REQUIRED',
      message: `An active ${spaceEmbeddingProvider} API key is required for this space`,
    });
  }

  async resolveChatAndEmbeddingCredentials(
    ownerUserId: string,
    spaceEmbeddingProvider: AiProviderId,
  ): Promise<ResolvedChatAndEmbeddingCredentials> {
    const aiMode = this.config.get('AI_PROVIDER_MODE', { infer: true });
    const quotaMode = await this.loadUserQuotaMode(ownerUserId);

    if (aiMode === 'stub') {
      const stubCred: ResolvedAiCredential = {
        quotaMode,
        provider: spaceEmbeddingProvider,
        apiKey: 'stub_non_network_credential',
      };
      return {
        embeddingCredential: stubCred,
        chatCredential: stubCred,
        chatModel: chatModelForProvider(spaceEmbeddingProvider),
      };
    }

    const activeKeys = await this.loadActiveByokKeys(ownerUserId);
    const matchingByok = activeKeys.find((k) => k.provider === spaceEmbeddingProvider);
    const anyByok = activeKeys[0];
    const managedOpenAiKey = this.config.get('OPENAI_API_KEY', { infer: true });
    const managedGeminiKey = this.config.get('GEMINI_API_KEY', { infer: true });

    let embeddingCredential: ResolvedAiCredential | null = null;
    if (matchingByok) {
      embeddingCredential = await this.decryptByokRow(ownerUserId, matchingByok);
    } else if (quotaMode === 'managed') {
      const key = spaceEmbeddingProvider === 'openai' ? managedOpenAiKey : managedGeminiKey;
      if (key) {
        embeddingCredential = {
          quotaMode: 'managed',
          provider: spaceEmbeddingProvider,
          apiKey: key,
        };
      }
    }

    if (!embeddingCredential) {
      throw new ConflictException({
        code: 'BYOK_KEY_REQUIRED',
        message: `An active ${spaceEmbeddingProvider} API key is required for this space`,
      });
    }

    let chatCredential: ResolvedAiCredential | null = null;
    if (matchingByok) {
      chatCredential = embeddingCredential;
    } else if (anyByok) {
      chatCredential = await this.decryptByokRow(ownerUserId, anyByok);
    } else if (quotaMode === 'managed' && managedOpenAiKey) {
      chatCredential = {
        quotaMode: 'managed',
        provider: 'openai',
        apiKey: managedOpenAiKey,
      };
    }

    if (!chatCredential) {
      throw new ConflictException({
        code: 'BYOK_KEY_REQUIRED',
        message: 'An active OpenAI or Gemini API key is required to chat',
      });
    }

    return {
      embeddingCredential,
      chatCredential,
      chatModel: chatModelForProvider(chatCredential.provider),
    };
  }

  private async loadUserQuotaMode(ownerUserId: string): Promise<AccountQuotaMode> {
    const [profile] = await this.dbService
      .getDb()
      .select({ activeQuotaMode: userProfiles.activeQuotaMode })
      .from(userProfiles)
      .where(eq(userProfiles.userId, ownerUserId))
      .limit(1);

    return profile?.activeQuotaMode === 'managed' ? 'managed' : 'byok';
  }

  private async loadActiveByokKeys(ownerUserId: string) {
    return this.dbService
      .getDb()
      .select()
      .from(userApiKeys)
      .where(and(eq(userApiKeys.ownerUserId, ownerUserId), eq(userApiKeys.healthStatus, 'active')));
  }

  private async decryptByokRow(
    ownerUserId: string,
    row: Awaited<ReturnType<AiCredentialResolverService['loadActiveByokKeys']>>[number],
  ): Promise<ResolvedAiCredential> {
    const plaintext = await this.credentialVault.decryptByokSecret({
      userId: ownerUserId,
      keyRecordId: row.id,
      provider: row.provider as AiProviderId,
      envelope: {
        masterKeyVersion: row.masterKeyVersion,
        wrappedDekBase64: row.wrappedDekBase64,
        dekWrapIvBase64: row.dekWrapIvBase64,
        dekWrapAuthTagBase64: row.dekWrapAuthTagBase64,
        ciphertextBase64: row.ciphertextBase64,
        payloadIvBase64: row.payloadIvBase64,
        payloadAuthTagBase64: row.payloadAuthTagBase64,
      },
    });
    return {
      quotaMode: 'byok',
      provider: row.provider as AiProviderId,
      apiKey: plaintext,
      keyRecordId: row.id,
    };
  }
}
