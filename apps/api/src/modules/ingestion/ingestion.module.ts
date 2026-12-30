import { Module } from '@nestjs/common';
import { IngestionValidationService } from '../documents/ingestion-validation.service.js';
import { DocumentIngestionService } from './document-ingestion.service.js';
import { IngestionWorkersService } from './ingestion-workers.service.js';
import { MarkdownChunkerService } from './markdown-chunker.service.js';
import { OutboxRelayService } from './outbox-relay.service.js';
import { PushNotificationProcessor } from './push-notification.processor.js';
import { QueueRegistry } from './queue.registry.js';
import { ResourcePurgeService } from './resource-purge.service.js';

@Module({
  providers: [
    IngestionValidationService,
    MarkdownChunkerService,
    QueueRegistry,
    DocumentIngestionService,
    ResourcePurgeService,
    PushNotificationProcessor,
    OutboxRelayService,
    IngestionWorkersService,
  ],
  exports: [
    MarkdownChunkerService,
    DocumentIngestionService,
    ResourcePurgeService,
    PushNotificationProcessor,
    OutboxRelayService,
  ],
})
export class IngestionModule {}
