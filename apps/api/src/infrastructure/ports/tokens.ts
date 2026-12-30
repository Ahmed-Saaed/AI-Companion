/**
 * WHY SYMBOL TOKENS INSTEAD OF INTERFACE NAMES OR CLASSES:
 * TypeScript interfaces erase completely at runtime in Node.js ESM. Using unique
 * Symbol.for(...) tokens allows domain services in src/modules/* to inject ports via
 * @Inject(LLM_PROVIDER_PORT) without ever importing an OpenAI, Gemini, BullMQ, R2,
 * or Google Play concrete class.
 */
export const LLM_PROVIDER_PORT = Symbol.for('ai-companion.port.LlmProviderPort');
export const EMBEDDING_PROVIDER_PORT = Symbol.for('ai-companion.port.EmbeddingProviderPort');
export const VECTOR_RETRIEVAL_PORT = Symbol.for('ai-companion.port.VectorRetrievalPort');
export const OBJECT_STORAGE_PORT = Symbol.for('ai-companion.port.ObjectStoragePort');
export const DOCUMENT_PARSER_PORT = Symbol.for('ai-companion.port.DocumentParserPort');
export const CREDENTIAL_VAULT_PORT = Symbol.for('ai-companion.port.CredentialVaultPort');
export const OUTBOX_JOB_PORT = Symbol.for('ai-companion.port.OutboxJobPort');
export const STREAM_BUFFER_PORT = Symbol.for('ai-companion.port.StreamBufferPort');
export const NOTIFICATION_PORT = Symbol.for('ai-companion.port.NotificationPort');
export const STORE_BILLING_PORT = Symbol.for('ai-companion.port.StoreBillingPort');
export const EMAIL_SENDER_PORT = Symbol.for('ai-companion.port.EmailSenderPort');

export const ALL_VENDOR_PORT_TOKENS = [
  LLM_PROVIDER_PORT,
  EMBEDDING_PROVIDER_PORT,
  VECTOR_RETRIEVAL_PORT,
  OBJECT_STORAGE_PORT,
  DOCUMENT_PARSER_PORT,
  CREDENTIAL_VAULT_PORT,
  OUTBOX_JOB_PORT,
  STREAM_BUFFER_PORT,
  NOTIFICATION_PORT,
  STORE_BILLING_PORT,
] as const;
