import { Module } from '@nestjs/common';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { IngestionValidationService } from './ingestion-validation.service.js';

@Module({
  controllers: [DocumentsController],
  providers: [IngestionValidationService, DocumentsService],
  exports: [IngestionValidationService, DocumentsService],
})
export class DocumentsModule {}
