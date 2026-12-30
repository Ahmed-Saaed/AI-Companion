/**
 * WHY THE UPLOAD IS A STATE MACHINE AROUND Expo SDK 58 File/UploadTask:
 * 1. `new File(uri).digest('SHA-256')` hashes natively in streaming fashion, so a 5 MB note never
 *    loads into JS memory, and the server still recomputes the authoritative hash on finalize.
 * 2. The bytes go straight to private R2/MinIO with a PUT on the presigned URL (never through
 *    our API). We must check for an explicit 2xx ourselves: `uploadAsync()` resolves for any
 *    HTTP status, and a 403 from an expired URL would otherwise look like a success.
 * 3. Any cancel or PUT failure issues DELETE for the `uploaded` row so abandoned documents do
 *    not hold one of the 5 concurrent slots until the server sweep removes them.
 * 4. `task.release()` always runs to free the native handle.
 */
import { useCallback, useRef, useState } from 'react';
import { File, UploadType, type UploadTask } from 'expo-file-system';
import {
  SYSTEM_LIMITS,
  type DocumentDto,
  type IngestionFailureCode,
  type SupportedSourceFormat,
} from '@ai-companion/shared';
import {
  readApiError,
  useCreateQuickNoteMutation,
  useCreateUploadUrlMutation,
  useDeleteDocumentMutation,
  useFinalizeUploadMutation,
} from './documents.api';

export type UploadErrorKey =
  | 'unsupported'
  | 'tooLarge'
  | 'tooLargeBook'
  | 'invalid'
  | 'concurrency'
  | 'quota'
  | 'uploadNotFound'
  | 'archived'
  | 'network'
  | 'generic';

export type UploadPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'hashing' }
  | { readonly kind: 'uploading'; readonly progress: number }
  | { readonly kind: 'finalizing' }
  | { readonly kind: 'saving' }
  | {
      readonly kind: 'error';
      readonly key: UploadErrorKey;
      readonly failureCode?: IngestionFailureCode;
    };

export interface DuplicatePrompt {
  readonly name: string;
  readonly status: string;
  readonly confirm: () => void;
  readonly dismiss: () => void;
}

export interface PickedNoteFile {
  readonly uri: string;
  readonly name: string;
}

export function formatFromFilename(name: string): SupportedSourceFormat | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith('.pdf')) {
    return 'pdf';
  }
  if (lower.endsWith('.epub')) {
    return 'epub';
  }
  if (lower.endsWith('.md')) {
    return 'md';
  }
  if (lower.endsWith('.txt')) {
    return 'txt';
  }
  return null;
}

export function trimFilenamePreservingExtension(
  rawName: string,
  format: SupportedSourceFormat,
): string {
  const trimmed = rawName.trim();
  if (trimmed.length <= SYSTEM_LIMITS.maxNoteFilenameLength) {
    return trimmed;
  }
  const ext = `.${format}`;
  const stemBudget = SYSTEM_LIMITS.maxNoteFilenameLength - ext.length;
  const stem = trimmed.slice(0, trimmed.length - ext.length);
  return `${Array.from(stem).slice(0, stemBudget).join('').trim()}${ext}`;
}

function mapErrorCode(
  code: string | undefined,
  status: number | string | undefined,
): UploadErrorKey {
  switch (code) {
    case 'CONCURRENCY_LIMIT_REACHED':
      return 'concurrency';
    case 'QUOTA_EXCEEDED':
      return 'quota';
    case 'UPLOAD_NOT_FOUND':
      return 'uploadNotFound';
    case 'SPACE_ARCHIVED':
      return 'archived';
    case 'UPLOAD_INVALID':
      return 'invalid';
    default:
      return status === 'FETCH_ERROR' ? 'network' : 'generic';
  }
}

function readExistingDuplicate(details: Record<string, unknown> | undefined): {
  name: string;
  status: string;
} {
  const existing = details?.['existingDocument'] as
    { originalFilename?: unknown; status?: unknown } | undefined;
  return {
    name: typeof existing?.originalFilename === 'string' ? existing.originalFilename : '',
    status: typeof existing?.status === 'string' ? existing.status : '',
  };
}

export function useNoteUpload(
  spaceId: string,
  onAccepted: (document: DocumentDto) => void,
  options?: { readonly onBookUploadStarted?: () => void },
) {
  const [phase, setPhase] = useState<UploadPhase>({ kind: 'idle' });
  const [duplicate, setDuplicate] = useState<DuplicatePrompt | null>(null);
  const taskRef = useRef<UploadTask | null>(null);
  const cancelledRef = useRef(false);

  const [createUploadUrl] = useCreateUploadUrlMutation();
  const [finalizeUpload] = useFinalizeUploadMutation();
  const [createQuickNote] = useCreateQuickNoteMutation();
  const [deleteDocument] = useDeleteDocumentMutation();

  const discardDocument = useCallback(
    async (documentId: string) => {
      try {
        await deleteDocument({ spaceId, documentId }).unwrap();
      } catch {
        // The server sweep marks stale `uploaded` rows UPLOAD_EXPIRED, so cleanup is best effort.
      }
    },
    [deleteDocument, spaceId],
  );

  const finalize = useCallback(
    async (documentId: string, allowDuplicate: boolean): Promise<void> => {
      setPhase({ kind: 'finalizing' });
      try {
        const result = await finalizeUpload({
          spaceId,
          documentId,
          body: allowDuplicate ? { allowDuplicate: true } : {},
        }).unwrap();
        setPhase({ kind: 'idle' });
        onAccepted(result.document);
      } catch (error) {
        const info = readApiError(error);
        if (info.code === 'DUPLICATE_DOCUMENT') {
          const existing = readExistingDuplicate(info.details);
          setPhase({ kind: 'idle' });
          setDuplicate({
            ...existing,
            confirm: () => {
              setDuplicate(null);
              void finalize(documentId, true);
            },
            dismiss: () => {
              setDuplicate(null);
              void discardDocument(documentId);
            },
          });
          return;
        }
        const failureCode = info.details?.['failureCode'];
        setPhase({
          kind: 'error',
          key: mapErrorCode(info.code, info.status),
          ...(typeof failureCode === 'string'
            ? { failureCode: failureCode as IngestionFailureCode }
            : {}),
        });
      }
    },
    [discardDocument, finalizeUpload, onAccepted, spaceId],
  );

  const uploadFile = useCallback(
    async (picked: PickedNoteFile, allowDuplicate = false): Promise<void> => {
      cancelledRef.current = false;
      const format = formatFromFilename(picked.name);
      if (!format) {
        setPhase({ kind: 'error', key: 'unsupported' });
        return;
      }

      const isBook = format === 'pdf' || format === 'epub';
      const maxBytes = isBook ? SYSTEM_LIMITS.maxFileBytes : SYSTEM_LIMITS.maxTextNoteBytes;
      const safeName = trimFilenamePreservingExtension(picked.name, format);

      setPhase({ kind: 'hashing' });
      let documentId: string | null = null;
      let task: UploadTask | null = null;
      const file = new File(picked.uri);
      let keepCachedFileForDuplicateRetry = false;
      try {
        const byteSize = file.size;
        if (byteSize > maxBytes) {
          setPhase({ kind: 'error', key: isBook ? 'tooLargeBook' : 'tooLarge' });
          return;
        }
        const contentHash = await file.digest('SHA-256');

        const created = await createUploadUrl({
          spaceId,
          body: { originalFilename: safeName, format, byteSize, contentHash, allowDuplicate },
        }).unwrap();
        documentId = created.document.id;

        if (isBook) {
          options?.onBookUploadStarted?.();
        }

        setPhase({ kind: 'uploading', progress: 0 });
        task = file.createUploadTask(created.upload.uploadUrl, {
          httpMethod: 'PUT',
          uploadType: UploadType.BINARY_CONTENT,
          headers: created.upload.requiredHeaders,
          onProgress: ({ bytesSent, totalBytes }) => {
            if (totalBytes > 0) {
              setPhase({ kind: 'uploading', progress: Math.min(bytesSent / totalBytes, 1) });
            }
          },
        });
        taskRef.current = task;
        const result = await task.uploadAsync();
        if (!result || result.status < 200 || result.status > 299) {
          throw new Error('upload_http_failure');
        }
        await finalize(documentId, false);
      } catch (error) {
        const info = readApiError(error);
        if (info.code === 'DUPLICATE_DOCUMENT') {
          keepCachedFileForDuplicateRetry = true;
          const existing = readExistingDuplicate(info.details);
          setPhase({ kind: 'idle' });
          setDuplicate({
            ...existing,
            confirm: () => {
              setDuplicate(null);
              void uploadFile(picked, true);
            },
            dismiss: () => {
              setDuplicate(null);
              try {
                file.delete();
              } catch {
                // ignore cache cleanup errors
              }
            },
          });
          return;
        }
        if (documentId) {
          await discardDocument(documentId);
        }
        if (cancelledRef.current) {
          setPhase({ kind: 'idle' });
          return;
        }
        setPhase({ kind: 'error', key: mapErrorCode(info.code, info.status ?? 'FETCH_ERROR') });
      } finally {
        taskRef.current = null;
        task?.release();
        if (!keepCachedFileForDuplicateRetry) {
          try {
            file.delete();
          } catch {
            // Best-effort cleanup of DocumentPicker cached copy.
          }
        }
      }
    },
    [createUploadUrl, discardDocument, finalize, options, spaceId],
  );

  const cancelUpload = useCallback(() => {
    cancelledRef.current = true;
    taskRef.current?.cancel();
  }, []);

  const saveQuickNote = useCallback(
    async (title: string, content: string, allowDuplicate = false): Promise<boolean> => {
      setPhase({ kind: 'saving' });
      try {
        const result = await createQuickNote({
          spaceId,
          body: { title, content, allowDuplicate },
        }).unwrap();
        setPhase({ kind: 'idle' });
        onAccepted(result.document);
        return true;
      } catch (error) {
        const info = readApiError(error);
        if (info.code === 'DUPLICATE_DOCUMENT') {
          const existing = readExistingDuplicate(info.details);
          setPhase({ kind: 'idle' });
          setDuplicate({
            ...existing,
            confirm: () => {
              setDuplicate(null);
              void saveQuickNote(title, content, true);
            },
            dismiss: () => setDuplicate(null),
          });
          return false;
        }
        const failureCode = info.details?.['failureCode'];
        setPhase({
          kind: 'error',
          key: mapErrorCode(info.code, info.status),
          ...(typeof failureCode === 'string'
            ? { failureCode: failureCode as IngestionFailureCode }
            : {}),
        });
        return false;
      }
    },
    [createQuickNote, onAccepted, spaceId],
  );

  const reset = useCallback(() => setPhase({ kind: 'idle' }), []);

  return { phase, duplicate, uploadFile, cancelUpload, saveQuickNote, reset };
}
