/**
 * WHY CREDENTIAL VAULT, OUTBOX, STREAM BUFFER, NOTIFICATION, AND BILLING ARE EXPLICIT PORTS:
 * 1. CredentialVaultPort enforces AES-256-GCM envelope encryption with per-row random data
 *    encryption keys (DEKs), versioned master keys (CURRENT + PREVIOUS for zero-downtime
 *    secret rotation), and userId:keyId:provider Authenticated Additional Data (AAD).
 *    BullMQ Redis payloads carry only keyRecordId; plaintext keys never enter Redis or logs.
 * 2. OutboxJobPort keeps domain modules decoupled from BullMQ while guaranteeing job records
 *    commit inside the same PostgreSQL transaction as document or deletion state transitions.
 * 3. StreamBufferPort abstracts the 15 minute Redis Stream replay cursor and active abort
 *    pub/sub triggered when a user cancels, logs out, or deletes their account.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type {
  AiProviderId,
  GenerationStreamEvent,
  SupportedUiLanguage,
} from '@ai-companion/shared';
import type { ResolvedAiCredential } from './ai.ports.js';

export interface EncryptedKeyEnvelope {
  readonly masterKeyVersion: string;
  readonly wrappedDekBase64: string;
  readonly dekWrapIvBase64: string;
  readonly dekWrapAuthTagBase64: string;
  readonly ciphertextBase64: string;
  readonly payloadIvBase64: string;
  readonly payloadAuthTagBase64: string;
}

export interface EncryptByokKeyInput {
  readonly userId: string;
  readonly keyRecordId: string;
  readonly provider: AiProviderId;
  readonly plaintextApiKey: string;
}

export interface DecryptByokKeyInput {
  readonly userId: string;
  readonly keyRecordId: string;
  readonly provider: AiProviderId;
  readonly envelope: EncryptedKeyEnvelope;
}

export interface CredentialVaultPort {
  encryptByokSecret(input: EncryptByokKeyInput): Promise<EncryptedKeyEnvelope>;
  decryptByokSecret(input: DecryptByokKeyInput): Promise<string>;
  resolveCredentialForExecution(params: {
    readonly userId: string;
    readonly keyRecordId?: string;
    readonly preferredProvider: AiProviderId;
  }): Promise<ResolvedAiCredential>;
}

/**
 * Pure Node node:crypto AES-256-GCM envelope encryption helper used by CredentialVaultPort.
 * Binds userId:keyId:provider as AAD on both the wrapped DEK and secret payload so swapping
 * an encrypted blob across rows or users fails GCM authentication immediately.
 */
export class AesGcmEnvelopeKeyring {
  private readonly keysByVersion = new Map<string, Buffer>();

  constructor(
    private readonly currentVersion: string,
    currentKeyBase64: string,
    previousVersionAndKey?: { readonly version: string; readonly keyBase64: string },
  ) {
    const currentKey = Buffer.from(currentKeyBase64, 'base64');
    if (currentKey.byteLength !== 32) {
      throw new Error('Current BYOK master key must decode to exactly 32 bytes');
    }
    this.keysByVersion.set(currentVersion, currentKey);

    if (previousVersionAndKey) {
      const prevKey = Buffer.from(previousVersionAndKey.keyBase64, 'base64');
      if (prevKey.byteLength !== 32) {
        throw new Error('Previous BYOK master key must decode to exactly 32 bytes');
      }
      this.keysByVersion.set(previousVersionAndKey.version, prevKey);
    }
  }

  private buildAad(userId: string, keyRecordId: string, provider: AiProviderId): Buffer {
    return Buffer.from(`${userId}:${keyRecordId}:${provider}`, 'utf8');
  }

  encrypt(input: EncryptByokKeyInput): EncryptedKeyEnvelope {
    const masterKey = this.keysByVersion.get(this.currentVersion);
    if (!masterKey) {
      throw new Error(`Missing current master key version ${this.currentVersion}`);
    }

    const aad = this.buildAad(input.userId, input.keyRecordId, input.provider);
    const dek = randomBytes(32);

    const payloadIv = randomBytes(12);
    const payloadCipher = createCipheriv('aes-256-gcm', dek, payloadIv);
    payloadCipher.setAAD(aad);
    const ciphertext = Buffer.concat([
      payloadCipher.update(input.plaintextApiKey, 'utf8'),
      payloadCipher.final(),
    ]);
    const payloadAuthTag = payloadCipher.getAuthTag();

    const dekWrapIv = randomBytes(12);
    const dekCipher = createCipheriv('aes-256-gcm', masterKey, dekWrapIv);
    dekCipher.setAAD(aad);
    const wrappedDek = Buffer.concat([dekCipher.update(dek), dekCipher.final()]);
    const dekWrapAuthTag = dekCipher.getAuthTag();

    dek.fill(0);

    return {
      masterKeyVersion: this.currentVersion,
      wrappedDekBase64: wrappedDek.toString('base64'),
      dekWrapIvBase64: dekWrapIv.toString('base64'),
      dekWrapAuthTagBase64: dekWrapAuthTag.toString('base64'),
      ciphertextBase64: ciphertext.toString('base64'),
      payloadIvBase64: payloadIv.toString('base64'),
      payloadAuthTagBase64: payloadAuthTag.toString('base64'),
    };
  }

  decrypt(input: DecryptByokKeyInput): string {
    const masterKey = this.keysByVersion.get(input.envelope.masterKeyVersion);
    if (!masterKey) {
      throw new Error(
        `Unknown master key version ${input.envelope.masterKeyVersion} during decryption`,
      );
    }

    const aad = this.buildAad(input.userId, input.keyRecordId, input.provider);

    const dekDecipher = createDecipheriv(
      'aes-256-gcm',
      masterKey,
      Buffer.from(input.envelope.dekWrapIvBase64, 'base64'),
    );
    dekDecipher.setAAD(aad);
    dekDecipher.setAuthTag(Buffer.from(input.envelope.dekWrapAuthTagBase64, 'base64'));
    const dek = Buffer.concat([
      dekDecipher.update(Buffer.from(input.envelope.wrappedDekBase64, 'base64')),
      dekDecipher.final(),
    ]);

    try {
      const payloadDecipher = createDecipheriv(
        'aes-256-gcm',
        dek,
        Buffer.from(input.envelope.payloadIvBase64, 'base64'),
      );
      payloadDecipher.setAAD(aad);
      payloadDecipher.setAuthTag(Buffer.from(input.envelope.payloadAuthTagBase64, 'base64'));
      const plaintext = Buffer.concat([
        payloadDecipher.update(Buffer.from(input.envelope.ciphertextBase64, 'base64')),
        payloadDecipher.final(),
      ]);
      return plaintext.toString('utf8');
    } finally {
      dek.fill(0);
    }
  }
}

export type BackgroundJobTopic =
  'document.ingest' | 'space.reindex' | 'resource.hard-purge' | 'notification.push';

export interface EnqueueOutboxJobRequest {
  readonly topic: BackgroundJobTopic;
  readonly deduplicationJobId: string;
  readonly ownerUserId: string;
  readonly payload: Readonly<Record<string, string | number | boolean | null>>;
}

export interface OutboxJobPort {
  stageInOutbox(request: EnqueueOutboxJobRequest): Promise<{ readonly outboxId: string }>;
  triggerImmediateRelaySweep(): Promise<void>;
}

export type StreamAbortReason = 'user_requested' | 'session_revoked' | 'account_deleting';

export interface StreamBufferPort {
  appendEvent(event: GenerationStreamEvent): Promise<void>;
  streamExists(generationId: string): Promise<boolean>;
  readEventsAfterSequence(
    generationId: string,
    afterSequence: number,
  ): Promise<readonly GenerationStreamEvent[]>;
  tailEvents(
    generationId: string,
    afterSequence: number,
    signal: AbortSignal,
  ): AsyncIterable<GenerationStreamEvent>;
  markAbortFlag(generationId: string, reason: StreamAbortReason): Promise<void>;
  getAbortFlag(generationId: string): Promise<StreamAbortReason | null>;
  publishStreamAbort(generationId: string, reason: StreamAbortReason): Promise<void>;
  subscribeAbort(
    generationId: string,
    onAbort: (reason: StreamAbortReason) => void,
  ): Promise<() => Promise<void>>;
}

export interface PushNotificationMessage {
  readonly expoPushToken: string;
  readonly title: string;
  readonly body: string;
  readonly dataPayload: Readonly<Record<string, string>>;
  readonly channelId?: string;
}

export interface SendPushNotificationsResult {
  readonly invalidTokens: readonly string[];
  readonly retryableError?: string;
}

/**
 * WHY BATCH NotificationPort RETURNS invalidTokens AND retryableError:
 * Expo Push API accepts batches up to 100 messages and reports per-token
 * DeviceNotRegistered errors separately from transient 5xx/network failures.
 * Returning both explicitly lets PushNotificationProcessor prune dead tokens
 * immediately while letting BullMQ retry transient Expo outages.
 */
export interface NotificationPort {
  sendPushNotifications(
    requests: readonly PushNotificationMessage[],
  ): Promise<SendPushNotificationsResult>;
}

export interface VerifiedStorePurchase {
  readonly productId: string;
  readonly purchaseTokenHash: string;
  readonly orderId: string;
  readonly purchasedAtIso: string;
  readonly isAcknowledged: boolean;
}

export interface StoreBillingPort {
  verifyGooglePlayBundlePurchase(params: {
    readonly productId: string;
    readonly purchaseToken: string;
  }): Promise<VerifiedStorePurchase>;
}

export interface SendPasswordResetEmailInput {
  readonly toEmail: string;
  readonly resetUrl: string;
  readonly language: SupportedUiLanguage;
}

/**
 * WHY TRANSACTIONAL AUTH EMAILS SIT BEHIND EmailSenderPort:
 * Better Auth dispatches password reset emails asynchronously. Keeping Resend behind a
 * pure Symbol port lets local dev and tests run with zero external keys via
 * ConsoleEmailSenderStub while enforcing real Resend delivery in production.
 */
export interface EmailSenderPort {
  sendPasswordReset(input: SendPasswordResetEmailInput): Promise<void>;
}
