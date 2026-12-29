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
import type {
  AiProviderId,
  EmbeddingModelId,
  RetrievalLanguageHint,
  SupportedSourceFormat,
} from '@ai-companion/shared';

export interface HybridRetrievalQuery {
  readonly ownerUserId: string;
  readonly knowledgeSpaceId: string;
  readonly embeddingProvider: AiProviderId;
  readonly embeddingModel: EmbeddingModelId;
  readonly queryVector1536: readonly number[];
  readonly rawQueryText: string;
  readonly normalizedQueryText: string;
  readonly languageHint: RetrievalLanguageHint;
  readonly limit: number;
  readonly documentIdsFilter?: readonly string[];
}

export interface RetrievedChunkMatch {
  readonly chunkId: string;
  readonly documentId: string;
  readonly documentTitle: string;
  readonly ordinal: number;
  readonly content: string;
  readonly pageNumber: number | null;
  readonly sectionPath: string | null;
  readonly fusedRrfScore: number;
  readonly semanticDistance: number | null;
  readonly lexicalRank: number | null;
}

export interface VectorRetrievalPort {
  searchHybrid(query: HybridRetrievalQuery): Promise<readonly RetrievedChunkMatch[]>;
}

/**
 * Normalizes Arabic diacritics (tashkeel), tatweel, and common letter variants
 * (alef hamza forms -> bare alef, alef maqsura -> yaa, taa marbuta -> haa) so
 * PostgreSQL full text indexing and search match standard Arabic prose reliably.
 */
export function normalizeArabicSearchText(input: string): string {
  return (
    input
      .normalize('NFKC')
      // Strip Arabic tashkeel diacritics (U+064B..U+065F, U+0670) and tatweel (U+0640)
      // Kept separate from the combining mark range to avoid misleading character class sequences.
      .replace(/(?:\u0640|[\u064B-\u065F\u0670])/g, '')
      // Unify alef variants (أ إ آ ٱ -> ا)
      .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
      // Unify alef maqsura to yaa (ى -> ي)
      .replace(/\u0649/g, '\u064A')
      // Unify taa marbuta to haa (ة -> ه)
      .replace(/\u0629/g, '\u0647')
      .replace(/\s+/g, ' ')
      .trim()
  );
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

export interface ObjectStoragePort {
  createPresignedUpload(request: CreatePresignedUploadRequest): Promise<PresignedUploadInstruction>;
  inspectUploadedObjectHeader(
    objectKey: string,
    headerByteCount: number,
  ): Promise<ObjectMetadataSnapshot>;
  downloadObjectToTempFile(objectKey: string, destinationFilePath: string): Promise<void>;
  deleteObject(objectKey: string): Promise<void>;
}

export interface ParseDocumentFileRequest {
  readonly tempFilePath: string;
  readonly format: SupportedSourceFormat;
  readonly maxPages: number;
  readonly timeoutMs: number;
}

export interface ExtractedDocumentSegment {
  readonly ordinal: number;
  readonly text: string;
  readonly pageNumber: number | null;
  readonly sectionPath: string | null;
  readonly charStart: number;
  readonly charEnd: number;
}

export type DocumentParseOutcome =
  | {
      readonly status: 'ok';
      readonly totalPages: number | null;
      readonly detectedLanguage: 'en' | 'ar' | 'mixed';
      readonly segments: readonly ExtractedDocumentSegment[];
    }
  | {
      readonly status: 'rejected';
      readonly failureCode:
        | 'SCANNED_IMAGE_PDF_UNSUPPORTED'
        | 'PAGE_LIMIT_EXCEEDED'
        | 'ARCHIVE_BOMB_DETECTED'
        | 'MALFORMED_DOCUMENT'
        | 'PARSER_TIMEOUT';
      readonly safeDiagnosticMessage: string;
    };

export interface DocumentParserPort {
  parseFromTempFile(request: ParseDocumentFileRequest): Promise<DocumentParseOutcome>;
}
