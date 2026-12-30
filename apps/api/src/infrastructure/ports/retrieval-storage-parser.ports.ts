/**
 * WHY RETRIEVAL, STORAGE, AND PARSER PORTS ENFORCE TENANT AND MEMORY INVARIANTS AT TYPE LEVEL:
 * 1. VectorRetrievalPort makes ownerUserId, knowledgeSpaceId, embeddingProvider, and
 *    embeddingModel non-optional so cross-tenant or mixed-embedding-model queries cannot
 *    compile without explicit scoping.
 * 2. ObjectStoragePort separates presigned client upload URLs (S3_PUBLIC_ENDPOINT) from
 *    server-side magic-byte inspection and worker temp-file streaming (S3_INTERNAL_ENDPOINT).
 * 3. DocumentParserPort accepts a temporary disk file path (never a 50 MB RAM Buffer) and
 *    streams segments incrementally so isolated worker_threads stay under their 256 MB cap.
 */
import {
  normalizeArabicSearchText,
  type AiProviderId,
  type EmbeddingModelId,
  type RetrievalLanguageHint,
  type SearchMatchType,
  type SearchMode,
  type SupportedSourceFormat,
} from '@ai-companion/shared';

export { normalizeArabicSearchText };

export interface HybridRetrievalQuery {
  readonly ownerUserId: string;
  readonly knowledgeSpaceId: string;
  readonly embeddingProvider: AiProviderId;
  readonly embeddingModel: EmbeddingModelId;
  readonly queryVector1536?: readonly number[];
  readonly rawQueryText: string;
  readonly normalizedQueryText: string;
  readonly languageHint: RetrievalLanguageHint;
  readonly limit: number;
  readonly mode?: SearchMode;
  readonly documentIdsFilter?: readonly string[];
  readonly formatsFilter?: readonly SupportedSourceFormat[];
  readonly semanticTopK?: number;
  readonly lexicalTopK?: number;
  readonly maxSemanticDistance?: number;
  readonly maxResults?: number;
}

export interface RetrievedChunkMatch {
  readonly chunkId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly documentFormat: SupportedSourceFormat;
  readonly ordinal: number;
  readonly content: string;
  readonly pageNumber: number | null;
  readonly pageEnd: number | null;
  readonly chapterTitle: string | null;
  readonly sectionPath: string | null;
  readonly matchType: SearchMatchType;
  readonly fusedRrfScore: number;
  readonly semanticDistance: number | null;
  readonly lexicalRank: number | null;
}

export interface VectorRetrievalPort {
  searchHybrid(query: HybridRetrievalQuery): Promise<readonly RetrievedChunkMatch[]>;
}

export interface CreatePresignedUploadRequest {
  readonly objectKey: string;
  readonly contentType: string;
  readonly exactByteLength: number;
  readonly expiresInSeconds: number;
}

export interface PresignedUploadInstruction {
  readonly uploadUrl: string;
  readonly method: 'PUT';
  readonly requiredHeaders: Readonly<Record<string, string>>;
  readonly expiresAtIso: string;
}

export interface ObjectMetadataSnapshot {
  readonly exists: boolean;
  readonly byteLength: number;
  readonly contentType: string | null;
  readonly headerBytes: Uint8Array;
}

export interface PutObjectBufferRequest {
  readonly objectKey: string;
  readonly contentType: string;
  readonly body: Buffer | Uint8Array;
}

export interface ObjectInspectAndHashSnapshot extends ObjectMetadataSnapshot {
  readonly contentHash: string;
  readonly exceededMaxBytes?: boolean;
}

export interface ObjectStoragePort {
  createPresignedUpload(request: CreatePresignedUploadRequest): Promise<PresignedUploadInstruction>;
  putObjectBuffer(request: PutObjectBufferRequest): Promise<void>;
  inspectUploadedObjectHeader(
    objectKey: string,
    headerByteCount: number,
  ): Promise<ObjectMetadataSnapshot>;
  inspectAndHashObject(
    objectKey: string,
    headerByteCount: number,
    maxBytes: number,
  ): Promise<ObjectInspectAndHashSnapshot>;
  downloadObjectToTempFile(objectKey: string, destinationFilePath: string): Promise<void>;
  deleteObject(objectKey: string): Promise<void>;
}

export interface ParseDocumentFileRequest {
  readonly tempFilePath: string;
  readonly format: SupportedSourceFormat;
  readonly maxPages: number;
  readonly maxExtractedChars: number;
  readonly timeoutMs: number;
}

export interface ExtractedDocumentSegment {
  readonly ordinal: number;
  readonly text: string;
  readonly pageNumber: number | null;
  readonly chapterIndex: number | null;
  readonly chapterTitle: string | null;
  readonly spineHref: string | null;
  readonly sectionPath: string | null;
  readonly charStart: number;
  readonly charEnd: number;
}

export type DocumentParseOutcome =
  | {
      readonly status: 'ok';
      readonly title: string | null;
      readonly author: string | null;
      readonly totalPages: number | null;
      readonly chapterCount: number | null;
      readonly detectedLanguage: 'en' | 'ar' | 'mixed';
      readonly segments: readonly ExtractedDocumentSegment[];
    }
  | {
      readonly status: 'rejected';
      readonly failureCode:
        | 'SCANNED_IMAGE_PDF_UNSUPPORTED'
        | 'PAGE_LIMIT_EXCEEDED'
        | 'EXTRACTED_TEXT_LIMIT_EXCEEDED'
        | 'PASSWORD_PROTECTED_DOCUMENT'
        | 'DRM_PROTECTED_EPUB'
        | 'ARCHIVE_BOMB_DETECTED'
        | 'MALFORMED_DOCUMENT'
        | 'EMPTY_DOCUMENT'
        | 'PARSER_TIMEOUT';
      readonly safeDiagnosticMessage: string;
    };

export interface DocumentParserPort {
  parseFromTempFile(request: ParseDocumentFileRequest): Promise<DocumentParseOutcome>;
}
