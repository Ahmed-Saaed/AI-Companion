import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  createQuickNoteRequestSchema,
  createUploadUrlRequestSchema,
  documentIdParamSchema,
  finalizeUploadRequestSchema,
  listDocumentChunksQuerySchema,
  listDocumentsQuerySchema,
  spaceIdParamSchema,
  type CreateQuickNoteRequest,
  type CreateQuickNoteResponse,
  type CreateUploadUrlRequest,
  type CreateUploadUrlResponse,
  type DeleteDocumentResponse,
  type DocumentDetailResponse,
  type DocumentIdParam,
  type FinalizeUploadRequest,
  type FinalizeUploadResponse,
  type ListDocumentChunksQuery,
  type ListDocumentChunksResponse,
  type ListDocumentsQuery,
  type ListDocumentsResponse,
  type RetryDocumentResponse,
  type SpaceIdParam,
} from '@ai-companion/shared';
import { CurrentUser, type AuthenticatedUser } from '../auth/current-user.decorator.js';
import { DocumentsService } from './documents.service.js';

@Controller('spaces/:spaceId')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post('documents/upload-url')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  createUploadUrl(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Body({ schema: createUploadUrlRequestSchema }) body: CreateUploadUrlRequest,
  ): Promise<CreateUploadUrlResponse> {
    return this.documentsService.createUploadUrl(currentUser.userId, params.spaceId, body);
  }

  @Post('documents/:documentId/finalize')
  @HttpCode(HttpStatus.OK)
  finalizeUpload(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: documentIdParamSchema }) params: DocumentIdParam,
    @Body({ schema: finalizeUploadRequestSchema.optional() }) body?: FinalizeUploadRequest,
  ): Promise<FinalizeUploadResponse> {
    return this.documentsService.finalizeUpload(
      currentUser.userId,
      params.spaceId,
      params.documentId,
      body ?? {},
    );
  }

  @Post('notes')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  createQuickNote(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Body({ schema: createQuickNoteRequestSchema }) body: CreateQuickNoteRequest,
  ): Promise<CreateQuickNoteResponse> {
    return this.documentsService.createQuickNote(currentUser.userId, params.spaceId, body);
  }

  @Get('documents')
  listDocuments(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: spaceIdParamSchema }) params: SpaceIdParam,
    @Query({ schema: listDocumentsQuerySchema }) query: ListDocumentsQuery,
  ): Promise<ListDocumentsResponse> {
    return this.documentsService.listDocuments(currentUser.userId, params.spaceId, query);
  }

  @Get('documents/:documentId')
  getDocumentDetail(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: documentIdParamSchema }) params: DocumentIdParam,
  ): Promise<DocumentDetailResponse> {
    return this.documentsService.getDocumentDetail(
      currentUser.userId,
      params.spaceId,
      params.documentId,
    );
  }

  @Get('documents/:documentId/chunks')
  listDocumentChunks(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: documentIdParamSchema }) params: DocumentIdParam,
    @Query({ schema: listDocumentChunksQuerySchema }) query: ListDocumentChunksQuery,
  ): Promise<ListDocumentChunksResponse> {
    return this.documentsService.listDocumentChunks(
      currentUser.userId,
      params.spaceId,
      params.documentId,
      query,
    );
  }

  @Post('documents/:documentId/retry')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  retryDocument(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: documentIdParamSchema }) params: DocumentIdParam,
  ): Promise<RetryDocumentResponse> {
    return this.documentsService.retryDocument(
      currentUser.userId,
      params.spaceId,
      params.documentId,
    );
  }

  @Delete('documents/:documentId')
  @HttpCode(HttpStatus.OK)
  deleteDocument(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Param({ schema: documentIdParamSchema }) params: DocumentIdParam,
  ): Promise<DeleteDocumentResponse> {
    return this.documentsService.deleteDocument(
      currentUser.userId,
      params.spaceId,
      params.documentId,
    );
  }
}
