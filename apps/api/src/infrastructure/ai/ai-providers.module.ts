import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ApiEnv } from '../../config/env.schema.js';
import { AiCredentialResolverService } from './ai-credential-resolver.service.js';
import { RoutingEmbeddingAdapter } from './embedding.adapters.js';
import { RoutingLlmAdapter } from './llm.adapters.js';
import { AesGcmEnvelopeKeyring } from '../ports/platform.ports.js';
import {
  CREDENTIAL_VAULT_PORT,
  EMBEDDING_PROVIDER_PORT,
  LLM_PROVIDER_PORT,
  type CredentialVaultPort,
} from '../ports/index.js';

/**
 * WHY THE VAULT IS BUILT FROM THE REAL KEYRING HERE:
 * The worker only needs to DECRYPT a BYOK secret to call the embedding provider. Plaintext
 * stays in memory for the call and never enters Redis payloads or logs.
 */
function createVault(config: ConfigService<ApiEnv, true>): CredentialVaultPort {
  const previousKey = config.get('BYOK_MASTER_KEY_PREVIOUS', { infer: true });
  const keyring = new AesGcmEnvelopeKeyring(
    config.get('BYOK_MASTER_KEY_VERSION', { infer: true }),
    config.get('BYOK_MASTER_KEY_CURRENT', { infer: true }),
    previousKey ? { version: 'previous', keyBase64: previousKey } : undefined,
  );
  return {
    async encryptByokSecret(input) {
      return keyring.encrypt(input);
    },
    async decryptByokSecret(input) {
      return keyring.decrypt(input);
    },
    async resolveCredentialForExecution() {
      throw new Error('resolveCredentialForExecution is wired in a later slice');
    },
  };
}

@Global()
@Module({
  providers: [
    {
      provide: EMBEDDING_PROVIDER_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>) =>
        new RoutingEmbeddingAdapter(config.get('AI_PROVIDER_MODE', { infer: true })),
    },
    {
      provide: LLM_PROVIDER_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ApiEnv, true>) =>
        new RoutingLlmAdapter(config.get('AI_PROVIDER_MODE', { infer: true })),
    },
    { provide: CREDENTIAL_VAULT_PORT, inject: [ConfigService], useFactory: createVault },
    AiCredentialResolverService,
  ],
  exports: [
    EMBEDDING_PROVIDER_PORT,
    LLM_PROVIDER_PORT,
    CREDENTIAL_VAULT_PORT,
    AiCredentialResolverService,
  ],
})
export class AiProvidersModule {}
