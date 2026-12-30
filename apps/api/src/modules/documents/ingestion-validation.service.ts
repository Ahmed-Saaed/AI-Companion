/**
 * WHY SERVER-SIDE PRECEDENCE-ORDERED VALIDATION NEVER TRUSTS CLIENT METADATA:
 * Mobile clients provide filename, format, byteSize, and contentHash in Step 1 only to
 * generate a presigned URL and fast-fail obvious duplicates. On Step 2 finalize (and on
 * quick notes), this service inspects the raw bytes in deterministic precedence order:
 *   FILE_TOO_LARGE -> EMPTY_DOCUMENT (0 bytes) -> INVALID_FILE_SIGNATURE (NUL bytes or
 *   binary magic headers) -> INVALID_UTF8_ENCODING (fatal TextDecoder) -> EMPTY_DOCUMENT
 *   (whitespace only after BOM strip)
 * PE detection is strictly gated on >= 64 bytes and a valid `PE\0\0` signature at
 * uint32LE(0x3C) so plain text notes starting with "MZ" are never falsely rejected.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Injectable } from '@nestjs/common';
import type { TerminalIngestionFailureCode } from '@ai-companion/shared';

export type NoteValidationResult =
  | {
      readonly ok: true;
      readonly byteSize: number;
      readonly contentHash: string;
      readonly normalizedText: string;
    }
  | {
      readonly ok: false;
      readonly failureCode: Extract<
        TerminalIngestionFailureCode,
        'FILE_TOO_LARGE' | 'EMPTY_DOCUMENT' | 'INVALID_FILE_SIGNATURE' | 'INVALID_UTF8_ENCODING'
      >;
    };

export type BookHeaderValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly failureCode: Extract<
        TerminalIngestionFailureCode,
        'FILE_TOO_LARGE' | 'EMPTY_DOCUMENT' | 'INVALID_FILE_SIGNATURE'
      >;
    };

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const; // PK\x03\x04

function hasPrefix(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.byteLength < signature.length) {
    return false;
  }
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) {
      return false;
    }
  }
  return true;
}

function isPeExecutable(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 64 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const peOffset = view.getUint32(0x3c, true);
  if (peOffset + 4 > bytes.byteLength) {
    return false;
  }
  return (
    bytes[peOffset] === 0x50 &&
    bytes[peOffset + 1] === 0x45 &&
    bytes[peOffset + 2] === 0x00 &&
    bytes[peOffset + 3] === 0x00
  );
}

function hasBinarySignatureOrNul(bytes: Uint8Array): boolean {
  // Check known binary magic headers first
  const pdfMagic = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
  const zipMagic = [0x50, 0x4b, 0x03, 0x04] as const; // PK\x03\x04
  const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
  const jpegMagic = [0xff, 0xd8, 0xff] as const;
  const gif87aMagic = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const; // GIF87a
  const gif89aMagic = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const; // GIF89a
  const elfMagic = [0x7f, 0x45, 0x4c, 0x46] as const; // \x7FELF

  if (
    hasPrefix(bytes, pdfMagic) ||
    hasPrefix(bytes, zipMagic) ||
    hasPrefix(bytes, pngMagic) ||
    hasPrefix(bytes, jpegMagic) ||
    hasPrefix(bytes, gif87aMagic) ||
    hasPrefix(bytes, gif89aMagic) ||
    hasPrefix(bytes, elfMagic) ||
    isPeExecutable(bytes)
  ) {
    return true;
  }

  // Reject any NUL byte (0x00) anywhere in a plain text or Markdown upload
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0x00) {
      return true;
    }
  }

  return false;
}

@Injectable()
export class IngestionValidationService {
  private readonly utf8Decoder = new TextDecoder('utf-8', { fatal: true });

  validateNoteBytes(bytes: Uint8Array, maxBytes: number): NoteValidationResult {
    if (bytes.byteLength > maxBytes) {
      return { ok: false, failureCode: 'FILE_TOO_LARGE' };
    }

    if (bytes.byteLength === 0) {
      return { ok: false, failureCode: 'EMPTY_DOCUMENT' };
    }

    if (hasBinarySignatureOrNul(bytes)) {
      return { ok: false, failureCode: 'INVALID_FILE_SIGNATURE' };
    }

    let decoded: string;
    try {
      decoded = this.utf8Decoder.decode(bytes);
    } catch {
      return { ok: false, failureCode: 'INVALID_UTF8_ENCODING' };
    }

    // Strip optional UTF-8 BOM (U+FEFF) and normalize CRLF -> LF
    const withoutBom = decoded.startsWith('\uFEFF') ? decoded.slice(1) : decoded;
    const normalizedText = withoutBom.replace(/\r\n?/g, '\n');

    if (normalizedText.trim().length === 0) {
      return { ok: false, failureCode: 'EMPTY_DOCUMENT' };
    }

    const contentHash = createHash('sha256').update(bytes).digest('hex');

    return {
      ok: true,
      byteSize: bytes.byteLength,
      contentHash,
      normalizedText,
    };
  }

  async validateNoteFile(tempFilePath: string, maxBytes: number): Promise<NoteValidationResult> {
    const buffer = await readFile(tempFilePath);
    return this.validateNoteBytes(buffer, maxBytes);
  }

  /**
   * Precedence-ordered header validation for digital PDF and EPUB uploads during finalize:
   *   FILE_TOO_LARGE -> EMPTY_DOCUMENT -> INVALID_FILE_SIGNATURE (%PDF- or PK\x03\x04).
   * Full PDF/EPUB structural and security parsing happens asynchronously in worker_threads.
   */
  validateBookHeader(
    format: 'pdf' | 'epub',
    byteLength: number,
    headerBytes: Uint8Array,
    maxBytes: number,
  ): BookHeaderValidationResult {
    if (byteLength > maxBytes) {
      return { ok: false, failureCode: 'FILE_TOO_LARGE' };
    }

    if (byteLength === 0) {
      return { ok: false, failureCode: 'EMPTY_DOCUMENT' };
    }

    if (format === 'pdf' && !hasPrefix(headerBytes, PDF_MAGIC)) {
      return { ok: false, failureCode: 'INVALID_FILE_SIGNATURE' };
    }

    if (format === 'epub' && !hasPrefix(headerBytes, ZIP_MAGIC)) {
      return { ok: false, failureCode: 'INVALID_FILE_SIGNATURE' };
    }

    return { ok: true };
  }
}
