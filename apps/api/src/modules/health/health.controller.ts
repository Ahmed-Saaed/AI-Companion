/**
 * WHY /health AND /ready ARE SEPARATE AND EXCLUDED FROM /v1:
 * Railway container probes hit /health for fast process liveness (never touching external
 * dependencies so transient DB hiccups do not restart healthy containers) and /ready for
 * readiness before routing traffic. Injecting all 10 Symbol ports here verifies at boot
 * and in /ready that the entire modular monolith DI boundary graph is wired without gaps.
 */
import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import type { HealthResponse, ReadinessResponse } from '@ai-companion/shared';
import type { FastifyReply } from 'fastify';
import { Public } from '../../common/decorators/public.decorator.js';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import {
  CREDENTIAL_VAULT_PORT,
  DOCUMENT_PARSER_PORT,
  EMBEDDING_PROVIDER_PORT,
  LLM_PROVIDER_PORT,
  NOTIFICATION_PORT,
  OBJECT_STORAGE_PORT,
  OUTBOX_JOB_PORT,
  STORE_BILLING_PORT,
  STREAM_BUFFER_PORT,
  VECTOR_RETRIEVAL_PORT,
  type CredentialVaultPort,
  type DocumentParserPort,
  type EmbeddingProviderPort,
  type LlmProviderPort,
  type NotificationPort,
  type ObjectStoragePort,
  type OutboxJobPort,
  type StoreBillingPort,
  type StreamBufferPort,
  type VectorRetrievalPort,
} from '../../infrastructure/ports/index.js';

@SkipThrottle()
@Controller()
export class HealthController {
  // Note: ConfigService is a runtime class import (never `import type`) so NestJS 12
  // decorator metadata resolves constructor index 0 at startup.
  constructor(
    private readonly config: ConfigService<ApiEnv, true>,
    private readonly databaseService: DatabaseService,
    @Inject(LLM_PROVIDER_PORT) private readonly llmPort: LlmProviderPort,
    @Inject(EMBEDDING_PROVIDER_PORT) private readonly embeddingPort: EmbeddingProviderPort,
    @Inject(VECTOR_RETRIEVAL_PORT) private readonly retrievalPort: VectorRetrievalPort,
    @Inject(OBJECT_STORAGE_PORT) private readonly storagePort: ObjectStoragePort,
    @Inject(DOCUMENT_PARSER_PORT) private readonly parserPort: DocumentParserPort,
    @Inject(CREDENTIAL_VAULT_PORT) private readonly vaultPort: CredentialVaultPort,
    @Inject(OUTBOX_JOB_PORT) private readonly outboxPort: OutboxJobPort,
    @Inject(STREAM_BUFFER_PORT) private readonly streamPort: StreamBufferPort,
    @Inject(NOTIFICATION_PORT) private readonly notificationPort: NotificationPort,
    @Inject(STORE_BILLING_PORT) private readonly billingPort: StoreBillingPort,
  ) {}

  @Public()
  @Get('health')
  getLiveness(): HealthResponse {
    return {
      status: 'ok',
      service: 'ai-companion-api',
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @Get('ready')
  async getReadiness(@Res({ passthrough: true }) reply: FastifyReply): Promise<ReadinessResponse> {
    const adapterMode = this.config.get('ADAPTER_MODE', { infer: true });
    const statusValue = adapterMode === 'stub' ? 'stub' : 'up';
    const databaseStatus = await this.databaseService.checkReadiness();

    const checks: ReadinessResponse['checks'] = {
      llmProviderPort: this.llmPort ? statusValue : 'down',
      embeddingProviderPort: this.embeddingPort ? statusValue : 'down',
      vectorRetrievalPort: this.retrievalPort ? statusValue : 'down',
      objectStoragePort: this.storagePort ? statusValue : 'down',
      documentParserPort: this.parserPort ? statusValue : 'down',
      credentialVaultPort: this.vaultPort ? statusValue : 'down',
      outboxJobPort: this.outboxPort ? statusValue : 'down',
      streamBufferPort: this.streamPort ? statusValue : 'down',
      notificationPort: this.notificationPort ? statusValue : 'down',
      storeBillingPort: this.billingPort ? statusValue : 'down',
      database: databaseStatus,
    };

    const anyDown = Object.values(checks).includes('down');
    if (anyDown) {
      reply.code(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return {
      status: anyDown ? 'error' : 'ok',
      adapterMode,
      checks,
      timestamp: new Date().toISOString(),
    };
  }
}
