/**
 * WHY UNICODE NFKC + CONTROL CHARACTER SANITIZATION FOR BOOK EXTRACTION:
 * Arabic PDFs frequently encode glyphs using Arabic Presentation Forms (U+FB50..U+FEFF)
 * and insert zero-width spaces (U+200B) or BOM markers (U+FEFF). Applying NFKC folds
 * presentation forms into standard Arabic code points so both chunk previews and Postgres
 * full-text search match user queries, while explicitly preserving Arabic joiners
 * (ZWNJ U+200C and ZWJ U+200D) and layout whitespace (\n, \t).
 */
import { SYSTEM_LIMITS, trimToCodePoints } from '@ai-companion/shared';

// Strip NUL (U+0000), C0 controls except \t (0x09) and \n (0x0A), DEL/C1 controls,
// zero-width space (U+200B), and BOM (U+FEFF). Preserves U+200C (ZWNJ) and U+200D (ZWJ).
const DISALLOWED_CONTROL_AND_NOISE_REGEX =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\uFEFF]/g;

export function sanitizeExtractedText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(DISALLOWED_CONTROL_AND_NOISE_REGEX, '');
}

export function sanitizeBookTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = sanitizeExtractedText(raw).replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) {
    return null;
  }
  const trimmed = trimToCodePoints(cleaned, SYSTEM_LIMITS.maxBookTitleLength);
  return trimmed.length > 0 ? trimmed : null;
}

export function sanitizeBookAuthor(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = sanitizeExtractedText(raw).replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) {
    return null;
  }
  const trimmed = trimToCodePoints(cleaned, SYSTEM_LIMITS.maxBookAuthorLength);
  return trimmed.length > 0 ? trimmed : null;
}

export function countNonWhitespaceChars(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 32 && code !== 0x00a0 && code !== 0x200c && code !== 0x200d) {
      count += 1;
    }
  }
  return count;
}
