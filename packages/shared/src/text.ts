/**
 * WHY PURE LANGUAGE DETECTION AND ARABIC NORMALIZATION LIVE IN packages/shared:
 * Both the backend ingestion worker (storing normalized_content for PostgreSQL FTS and
 * setting documents.language) and mobile/shared tests must agree on deterministic
 * English/Arabic detection, Arabic diacritic/letter normalization, and ASCII-safe object
 * storage filename derivation with zero Node.js or React Native runtime dependencies.
 */
import type { DocumentLanguage, NoteUploadFormat, SupportedSourceFormat } from './domain.js';

const ARABIC_LETTER_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const LATIN_LETTER_REGEX = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F]/g;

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

/**
 * Deterministically classifies a document as English ('en'), Arabic ('ar'), or
 * bilingual ('mixed') by counting Arabic script code points vs Latin letters.
 * Defaults to 'en' when no Arabic or Latin letters exist (e.g. code or digits only).
 */
export function detectDocumentLanguage(text: string): DocumentLanguage {
  const arabicMatches = text.match(ARABIC_LETTER_REGEX);
  const latinMatches = text.match(LATIN_LETTER_REGEX);

  const arabicCount = arabicMatches?.length ?? 0;
  const latinCount = latinMatches?.length ?? 0;
  const total = arabicCount + latinCount;

  if (total === 0) {
    return 'en';
  }

  const arabicRatio = arabicCount / total;
  if (arabicRatio >= 0.7) {
    return 'ar';
  }
  if (arabicRatio <= 0.15) {
    return 'en';
  }
  return 'mixed';
}

export function getDeterministicDocumentMimeType(
  format: SupportedSourceFormat,
):
  | 'text/plain; charset=utf-8'
  | 'text/markdown; charset=utf-8'
  | 'application/pdf'
  | 'application/epub+zip' {
  switch (format) {
    case 'pdf':
      return 'application/pdf';
    case 'epub':
      return 'application/epub+zip';
    case 'md':
      return 'text/markdown; charset=utf-8';
    case 'txt':
      return 'text/plain; charset=utf-8';
  }
}

export function getDeterministicNoteMimeType(
  format: NoteUploadFormat,
): 'text/plain; charset=utf-8' | 'text/markdown; charset=utf-8' {
  return format === 'md' ? 'text/markdown; charset=utf-8' : 'text/plain; charset=utf-8';
}

/**
 * WHY ASCII-SAFE normalized_filename:
 * Users upload Arabic or Unicode book/note titles (stored verbatim in original_filename),
 * while R2/S3 object keys stay strictly ASCII ([a-z0-9._-]) so presigned URLs,
 * SigV4 canonical paths, and Content-Disposition headers never suffer encoding mismatches.
 */
export function normalizeDocumentFilename(
  originalFilename: string,
  format: SupportedSourceFormat,
): string {
  const expectedExt = `.${format}`;
  const trimmed = originalFilename.trim();
  const withoutExt = trimmed.toLowerCase().endsWith(expectedExt)
    ? trimmed.slice(0, trimmed.length - expectedExt.length)
    : trimmed;

  const asciiStem = withoutExt
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 120);

  if (asciiStem.length === 0) {
    const fallbackStem = format === 'pdf' || format === 'epub' ? 'book' : 'note';
    return `${fallbackStem}${expectedExt}`;
  }
  return `${asciiStem}${expectedExt}`;
}

export function normalizeNoteFilename(originalFilename: string, format: NoteUploadFormat): string {
  return normalizeDocumentFilename(originalFilename, format);
}

/**
 * WHY CODE-POINT SAFE TRIMMING:
 * JavaScript String.prototype.slice() splits UTF-16 surrogate pairs (such as emoji or
 * astral-plane symbols), producing invalid lone surrogates in JSON or push payloads.
 * Iterating code points via Array.from() guarantees valid Unicode boundaries.
 */
export function trimToCodePoints(input: string, maxCodePoints: number): string {
  const trimmed = input.trim();
  const codePoints = Array.from(trimmed);
  if (codePoints.length <= maxCodePoints) {
    return trimmed;
  }
  return codePoints.slice(0, maxCodePoints).join('').trim();
}
