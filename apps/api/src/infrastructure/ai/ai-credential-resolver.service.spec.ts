import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { CredentialVaultPort } from '../ports/index.js';
import { AiCredentialResolverService } from './ai-credential-resolver.service.js';

describe('AiCredentialResolverService (Spec 0009 AC-5)', () => {
  function createMocks(options: {
    aiMode: 'stub' | 'live';
    quotaMode?: 'managed' | 'byok';
    activeKeys?: Array<{
      id: string;
      provider: string;
      masterKeyVersion: string;
      wrappedDekBase64: string;
      dekWrapIvBase64: string;
      dekWrapAuthTagBase64: string;
      ciphertextBase64: string;
      payloadIvBase64: string;
      payloadAuthTagBase64: string;
    }>;
    openaiKey?: string;
    geminiKey?: string;
  }) {
    let selectCall = 0;
    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => {
            selectCall += 1;
            if (selectCall === 1) {
              return {
                limit: vi
                  .fn()
                  .mockResolvedValue(
                    options.quotaMode ? [{ activeQuotaMode: options.quotaMode }] : [],
                  ),
              };
            }
            return Promise.resolve(options.activeKeys ?? []);
          }),
        })),
      })),
    };

    const config = {
      get: vi.fn((key: string) => {
        if (key === 'AI_PROVIDER_MODE') return options.aiMode;
        if (key === 'OPENAI_API_KEY') return options.openaiKey;
        if (key === 'GEMINI_API_KEY') return options.geminiKey;
        return undefined;
      }),
    };

    const vault: CredentialVaultPort = {
      encryptByokSecret: vi.fn(),
      decryptByokSecret: vi.fn().mockResolvedValue('decrypted-byok-secret'),
      resolveCredentialForExecution: vi.fn(),
    };

    const service = new AiCredentialResolverService(
      { getDb: () => db } as never,
      config as never,
      vault,
    );

    return { service, vault };
  }

  it('returns deterministic stub credentials without querying user_api_keys when AI_PROVIDER_MODE=stub', async () => {
    const { service, vault } = createMocks({ aiMode: 'stub', quotaMode: 'managed' });
    const res = await service.resolveEmbeddingCredential('user-1', 'openai');

    expect(res.aiMode).toBe('stub');
    expect(res.credential).toEqual({
      quotaMode: 'managed',
      provider: 'openai',
      apiKey: 'stub_non_network_credential',
    });
    expect(vault.decryptByokSecret).not.toHaveBeenCalled();
  });

  it('decrypts a matching active BYOK key in live mode and returns quotaMode=byok', async () => {
    const { service, vault } = createMocks({
      aiMode: 'live',
      quotaMode: 'managed',
      activeKeys: [
        {
          id: 'key-gem-1',
          provider: 'google-gemini',
          masterKeyVersion: 'v1',
          wrappedDekBase64: 'w',
          dekWrapIvBase64: 'i',
          dekWrapAuthTagBase64: 't',
          ciphertextBase64: 'c',
          payloadIvBase64: 'pi',
          payloadAuthTagBase64: 'pt',
        },
      ],
    });

    const res = await service.resolveEmbeddingCredential('user-1', 'google-gemini');
    expect(res.aiMode).toBe('live');
    expect(res.credential).toEqual({
      quotaMode: 'byok',
      provider: 'google-gemini',
      apiKey: 'decrypted-byok-secret',
      keyRecordId: 'key-gem-1',
    });
    expect(vault.decryptByokSecret).toHaveBeenCalledTimes(1);
  });

  it('falls back to managed server key in live mode when quotaMode=managed and no BYOK key exists', async () => {
    const { service } = createMocks({
      aiMode: 'live',
      quotaMode: 'managed',
      activeKeys: [],
      openaiKey: 'sk-managed-openai',
    });

    const res = await service.resolveEmbeddingCredential('user-1', 'openai');
    expect(res.credential).toEqual({
      quotaMode: 'managed',
      provider: 'openai',
      apiKey: 'sk-managed-openai',
    });
  });

  it('throws 409 BYOK_KEY_REQUIRED without leaking secrets when live mode lacks a required key', async () => {
    const { service } = createMocks({
      aiMode: 'live',
      quotaMode: 'byok',
      activeKeys: [],
      openaiKey: 'sk-managed-should-not-be-used-for-byok',
    });

    try {
      await service.resolveEmbeddingCredential('user-1', 'openai');
      expect.unreachable('Expected ConflictException');
    } catch (err) {
      expect(err).toBeInstanceOf(ConflictException);
      const response = (err as ConflictException).getResponse() as {
        code: string;
        message: string;
      };
      expect(response.code).toBe('BYOK_KEY_REQUIRED');
      expect(response.message).not.toContain('sk-managed');
    }
  });
});
