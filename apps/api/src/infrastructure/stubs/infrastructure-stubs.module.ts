/**
 * WHY OFFLINE DETERMINISTIC STUBS SHIP IN FEATURE 1:
 * Every external boundary (OpenAI/Gemini, pgvector hybrid search, R2 storage, worker_threads
 * parsers, BullMQ outbox, Redis SSE streams, Expo Push, and Google Play Billing) sits behind
 * a Symbol port token. Binding deterministic in-memory stubs when ADAPTER_MODE=stub lets
 * developers and CI boot both main.ts and worker.ts offline with zero cloud keys, while real
 * adapters swap into these exact tokens slice by slice without touching domain module code.
 */
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EMBEDDING_VECTOR_DIMENSIONS, type GenerationStreamEvent } from '@ai-companion/shared';
import type { ApiEnv } from '../../config/env.schema.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { StorageModule } from '../storage/storage.module.js';
import {
  AesGcmEnvelopeKeyring,
  CREDENTIAL_VAULT_PORT,
  DOCUMENT_PARSER_PORT,
  EMBEDDING_PROVIDER_PORT,
  LLM_PROVIDER_PORT,
  NOTIFICATION_PORT,
  STORE_BILLING_PORT,
  STREAM_BUFFER_PORT,
  VECTOR_RETRIEVAL_PORT,
  normalizeAndValidateL2Vector1536,
  type CredentialVaultPort,
  type DocumentParserPort,
  type EmbeddingProviderPort,
  type LlmProviderPort,
  type NotificationPort,
  type StoreBillingPort,
  type StreamBufferPort,
  type VectorRetrievalPort,
} from '../ports/index.js';

const stubLlmAdapter: LlmProviderPort = {
  async *streamGroundedChat(request) {
    if (request.signal.aborted) {
      yield { type: 'finished', inputTokens: 0, outputTokens: 0, finishReason: 'cancelled' };
      return;
    }
    yield { type: 'token', delta: '[stub] Grounded response ready.' };
    yield { type: 'finished', inputTokens: 16, outputTokens: 5, finishReason: 'stop' };
  },
  async generateStructured(request) {
    const parsed = request.outputSchema.parse({});
    return { output: parsed, inputTokens: 10, outputTokens: 10 };
  },
};

const stubEmbeddingAdapter: EmbeddingProviderPort = {
  async embedBatch(request) {
    const basis = new Array<number>(EMBEDDING_VECTOR_DIMENSIONS).fill(0);
    basis[0] = 1;
    const unitVector = normalizeAndValidateL2Vector1536(basis);
    return {
      provider: request.credential.provider,
      model: request.model,
      dimensions: EMBEDDING_VECTOR_DIMENSIONS,
      vectors: request.texts.map(() => unitVector),
      inputTokens: request.texts.length * 8,
    };
  },
};

const stubVectorRetrievalAdapter: VectorRetrievalPort = {
  async searchHybrid() {
    return [];
  },
};

const stubDocumentParserAdapter: DocumentParserPort = {
  async parseFromTempFile() {
    return {
      status: 'ok',
      totalPages: 1,
      detectedLanguage: 'en',
      segments: [],
    };
  },
};

function createStubCredentialVault(config: ConfigService<ApiEnv, true>): CredentialVaultPort {
  const version = config.get('BYOK_MASTER_KEY_VERSION', { infer: true });
  const currentKey = config.get('BYOK_MASTER_KEY_CURRENT', { infer: true });
  const keyring = new AesGcmEnvelopeKeyring(version, currentKey);

  return {
    async encryptByokSecret(input) {
      return keyring.encrypt(input);
    },
    async decryptByokSecret(input) {
      return keyring.decrypt(input);
    },
    async resolveCredentialForExecution(params) {
      return {
        quotaMode: params.keyRecordId ? 'byok' : 'managed',
        provider: params.preferredProvider,
        apiKey: 'stub_non_network_credential',
        ...(params.keyRecordId ? { keyRecordId: params.keyRecordId } : {}),
      };
    },
  };
}

function createInMemoryStreamBuffer(): StreamBufferPort {
  const eventsByGeneration = new Map<string, GenerationStreamEvent[]>();
  return {
    async appendEvent(event) {
      const existing = eventsByGeneration.get(event.generationId) ?? [];
      existing.push(event);
      eventsByGeneration.set(event.generationId, existing);
    },
    async readEventsAfterSequence(generationId, afterSequence) {
      const existing = eventsByGeneration.get(generationId) ?? [];
      return existing.filter((evt) => evt.sequence > afterSequence);
    },
    async publishStreamAbort() {},
  };
}

const stubNotificationAdapter: NotificationPort = {
  async registerPushToken() {},
  async sendPushNotification() {},
};

const stubStoreBillingAdapter: StoreBillingPort = {
  async verifyGooglePlayBundlePurchase(params) {
    return {
      productId: params.productId,
      purchaseTokenHash: 'stub_hash',
      orderId: 'GPA.0000-0000-0000-00000',
      purchasedAtIso: new Date().toISOString(),
      isAcknowledged: true,
    };
  },
};

@Module({
  imports: [StorageModule, OutboxModule],
  providers: [
    { provide: LLM_PROVIDER_PORT, useValue: stubLlmAdapter },
    { provide: EMBEDDING_PROVIDER_PORT, useValue: stubEmbeddingAdapter },
    { provide: VECTOR_RETRIEVAL_PORT, useValue: stubVectorRetrievalAdapter },
    { provide: DOCUMENT_PARSER_PORT, useValue: stubDocumentParserAdapter },
    {
      provide: CREDENTIAL_VAULT_PORT,
      inject: [ConfigService],
      useFactory: createStubCredentialVault,
    },
    { provide: STREAM_BUFFER_PORT, useFactory: createInMemoryStreamBuffer },
    { provide: NOTIFICATION_PORT, useValue: stubNotificationAdapter },
    { provide: STORE_BILLING_PORT, useValue: stubStoreBillingAdapter },
  ],
  exports: [
    StorageModule,
    OutboxModule,
    LLM_PROVIDER_PORT,
    EMBEDDING_PROVIDER_PORT,
    VECTOR_RETRIEVAL_PORT,
    DOCUMENT_PARSER_PORT,
    CREDENTIAL_VAULT_PORT,
    STREAM_BUFFER_PORT,
    NOTIFICATION_PORT,
    STORE_BILLING_PORT,
  ],
})
export class InfrastructureStubsModule {}
