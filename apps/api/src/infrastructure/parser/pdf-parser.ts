/**
 * WHY pdfjs-dist LEGACY NODE BUILD WITH CMAPS AND isEvalSupported: false:
 * 1. isEvalSupported: false disables dynamic Function() evaluation inside untrusted PDF
 *    font/shading streams; disableFontFace and useWorkerFetch keep parsing headless and
 *    offline inside the isolated worker_threads sandbox.
 * 2. Arabic digital PDFs routinely use Identity-H CIDFont encodings that silently extract
 *    empty or garbled text unless pdfjs-dist's bundled compressed CMaps are wired via
 *    cMapUrl + cMapPacked: true.
 * 3. Precedence order is strict: PASSWORD_PROTECTED_DOCUMENT (user password required;
 *    owner-password-only PDFs open normally) -> MALFORMED_DOCUMENT -> PAGE_LIMIT_EXCEEDED
 *    -> EXTRACTED_TEXT_LIMIT_EXCEEDED -> SCANNED_IMAGE_PDF_UNSUPPORTED (< 30 avg chars/page).
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { detectDocumentLanguage, SYSTEM_LIMITS } from '@ai-companion/shared';
import type {
  DocumentParseOutcome,
  ExtractedDocumentSegment,
  ParseDocumentFileRequest,
} from '../ports/index.js';
import {
  countNonWhitespaceChars,
  sanitizeBookAuthor,
  sanitizeBookTitle,
  sanitizeExtractedText,
} from './text-sanitizer.js';

interface OutlineEntry {
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly startPage: number;
}

function resolveCMapUrl(): string {
  const require = createRequire(import.meta.url);
  const pkgJsonPath = require.resolve('pdfjs-dist/package.json');
  const cmapsDir = join(dirname(pkgJsonPath), 'cmaps') + sep;
  return pathToFileURL(cmapsDir).href;
}

function isPasswordError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const err = error as { name?: unknown; code?: unknown; message?: unknown };
  if (err.name === 'PasswordException') {
    return true;
  }
  if (typeof err.message === 'string' && /password/i.test(err.message)) {
    return true;
  }
  return false;
}

export async function parsePdfFile(
  request: ParseDocumentFileRequest,
): Promise<DocumentParseOutcome> {
  const fileBytes = await readFile(request.tempFilePath);
  const data = new Uint8Array(fileBytes.buffer, fileBytes.byteOffset, fileBytes.byteLength);

  // Import legacy Node build dynamically so it only loads inside the isolated worker thread.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const cMapUrl = resolveCMapUrl();

  const loadingTask = pdfjs.getDocument({
    data,
    // pdfjs-dist v6 permanently removed dynamic eval() support; disableFontFace and
    // useWorkerFetch keep parsing headless and offline inside worker_threads.
    disableFontFace: true,
    useWorkerFetch: false,
    cMapUrl,
    cMapPacked: true,
    verbosity: 0,
  });

  let pdfDoc: Awaited<typeof loadingTask.promise>;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (error) {
    if (isPasswordError(error)) {
      return {
        status: 'rejected',
        failureCode: 'PASSWORD_PROTECTED_DOCUMENT',
        safeDiagnosticMessage: 'PDF requires a user password to open',
      };
    }
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'PDF structure could not be parsed',
    };
  }

  try {
    const totalPages = pdfDoc.numPages;
    if (!Number.isInteger(totalPages) || totalPages <= 0) {
      return {
        status: 'rejected',
        failureCode: 'MALFORMED_DOCUMENT',
        safeDiagnosticMessage: 'PDF contains zero pages',
      };
    }

    if (totalPages > request.maxPages) {
      return {
        status: 'rejected',
        failureCode: 'PAGE_LIMIT_EXCEEDED',
        safeDiagnosticMessage: `PDF has ${totalPages} pages, exceeding the ${request.maxPages} page limit`,
      };
    }

    // Extract title/author metadata (blank strings normalize to null).
    let title: string | null = null;
    let author: string | null = null;
    try {
      const metadata = await pdfDoc.getMetadata();
      const info = metadata?.info as Record<string, unknown> | undefined;
      title = sanitizeBookTitle(info?.['Title']);
      author = sanitizeBookAuthor(info?.['Author']);
    } catch {
      // Malformed optional metadata should not fail text extraction.
    }

    // Resolve top-level PDF outline into sorted chapter ranges.
    const outlineEntries: OutlineEntry[] = [];
    try {
      const rawOutline = await pdfDoc.getOutline();
      if (Array.isArray(rawOutline) && rawOutline.length > 0) {
        const resolved: { title: string; startPage: number }[] = [];
        for (const item of rawOutline) {
          const itemTitle = sanitizeBookTitle(item.title);
          if (!itemTitle) {
            continue;
          }
          let dest: unknown = item.dest;
          if (typeof dest === 'string') {
            dest = await pdfDoc.getDestination(dest).catch(() => null);
          }
          if (Array.isArray(dest) && dest[0]) {
            try {
              const pageIdx = await pdfDoc.getPageIndex(
                dest[0] as Parameters<typeof pdfDoc.getPageIndex>[0],
              );
              if (Number.isInteger(pageIdx) && pageIdx >= 0 && pageIdx < totalPages) {
                resolved.push({ title: itemTitle, startPage: pageIdx + 1 });
              }
            } catch {
              // Skip broken outline destination references.
            }
          }
        }
        resolved.sort((a, b) => a.startPage - b.startPage);
        resolved.forEach((entry, idx) => {
          outlineEntries.push({
            chapterIndex: idx + 1,
            chapterTitle: entry.title,
            startPage: entry.startPage,
          });
        });
      }
    } catch {
      // Missing or broken outline falls back to chapterCount = null.
    }

    const chapterForPage = (pageNumber: number): OutlineEntry | null => {
      if (outlineEntries.length === 0) {
        return null;
      }
      let active: OutlineEntry | null = null;
      for (const entry of outlineEntries) {
        if (entry.startPage <= pageNumber) {
          active = entry;
        } else {
          break;
        }
      }
      return active;
    };

    const segments: ExtractedDocumentSegment[] = [];
    let totalExtractedChars = 0;
    let totalNonWhitespaceChars = 0;
    let globalOffset = 0;
    let languageSample = '';

    for (let pageNumber = 1; pageNumber <= totalPages; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      const parts: string[] = [];

      for (const item of textContent.items) {
        if ('str' in item && typeof item.str === 'string') {
          parts.push(item.str);
          if ('hasEOL' in item && item.hasEOL) {
            parts.push('\n');
          } else {
            parts.push(' ');
          }
        }
      }
      page.cleanup();

      const cleaned = sanitizeExtractedText(parts.join(''))
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      totalExtractedChars += cleaned.length;
      if (totalExtractedChars > request.maxExtractedChars) {
        return {
          status: 'rejected',
          failureCode: 'EXTRACTED_TEXT_LIMIT_EXCEEDED',
          safeDiagnosticMessage: `Extracted PDF text exceeded ${request.maxExtractedChars} characters`,
        };
      }

      totalNonWhitespaceChars += countNonWhitespaceChars(cleaned);

      if (cleaned.length > 0) {
        if (languageSample.length < 50_000) {
          languageSample +=
            (languageSample.length > 0 ? '\n' : '') +
            cleaned.slice(0, 50_000 - languageSample.length);
        }
        const chapter = chapterForPage(pageNumber);
        const charStart = globalOffset;
        const charEnd = charStart + cleaned.length;
        globalOffset = charEnd + 2; // account for separator between segments

        segments.push({
          ordinal: segments.length,
          text: cleaned,
          pageNumber,
          chapterIndex: chapter?.chapterIndex ?? null,
          chapterTitle: chapter?.chapterTitle ?? null,
          spineHref: null,
          sectionPath: chapter?.chapterTitle ?? null,
          charStart,
          charEnd,
        });
      }
    }

    const avgCharsPerPage = totalNonWhitespaceChars / totalPages;
    if (avgCharsPerPage < SYSTEM_LIMITS.minPdfAvgNonWhitespaceCharsPerPage) {
      return {
        status: 'rejected',
        failureCode: 'SCANNED_IMAGE_PDF_UNSUPPORTED',
        safeDiagnosticMessage: `PDF averages ${Math.round(avgCharsPerPage)} non-whitespace chars/page (minimum ${SYSTEM_LIMITS.minPdfAvgNonWhitespaceCharsPerPage})`,
      };
    }

    const detectedLanguage = detectDocumentLanguage(languageSample);
    return {
      status: 'ok',
      title,
      author,
      totalPages,
      chapterCount: outlineEntries.length > 0 ? outlineEntries.length : null,
      detectedLanguage,
      segments,
    };
  } catch {
    return {
      status: 'rejected',
      failureCode: 'MALFORMED_DOCUMENT',
      safeDiagnosticMessage: 'PDF page extraction encountered a malformed stream',
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}
