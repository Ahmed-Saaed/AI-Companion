/**
 * WHY CODEPOINT-TRACKED ARABIC NFKC EXCERPT HIGHLIGHTING:
 * Arabic readers frequently search without diacritics ("الاسلام", "معرفة") against
 * vocalized book passages ("الإسلام", "مَعْرِفَة") or PDF presentation ligatures (NFKC).
 * Walking the original chunk codepoint by codepoint preserves exact UTF-16 [origStart, origEnd)
 * offsets across NFKC expansion, diacritic stripping, Alef/Teh Marbuta/Alef Maksura folding,
 * and whitespace collapsing, while expanding spans to include trailing combining tashkeel so
 * React Native <Text> slices never split an Arabic glyph or UTF-16 surrogate pair.
 */
import { SEARCH_CONFIG, type SearchHighlightRange } from '@ai-companion/shared';

interface NormalizedCharSpan {
  readonly char: string;
  readonly origStart: number;
  origEnd: number;
}

const ARABIC_DIACRITIC_REGEX = /[\u064B-\u065F\u0670]/;
const ARABIC_TATWEEL = '\u0640';

function foldNormalizedChar(ch: string): string {
  switch (ch) {
    case '\u0622': // آ
    case '\u0623': // أ
    case '\u0625': // إ
    case '\u0671': // ٱ
      return '\u0627'; // ا
    case '\u0649': // ى
      return '\u064A'; // ي
    case '\u0629': // ة
      return '\u0647'; // ه
    default:
      if (ch >= 'A' && ch <= 'Z') {
        return ch.toLowerCase();
      }
      return ch;
  }
}

function normalizeWithOriginSpans(text: string): {
  readonly normalized: string;
  readonly spans: readonly NormalizedCharSpan[];
} {
  const spans: NormalizedCharSpan[] = [];
  let offset = 0;

  for (const cp of text) {
    const origStart = offset;
    const origEnd = offset + cp.length;
    offset = origEnd;

    const nfkc = cp.normalize('NFKC');
    for (const ch of nfkc) {
      if (ARABIC_DIACRITIC_REGEX.test(ch)) {
        // Attach trailing combining diacritics to the preceding non-whitespace base letter
        // so highlights encompass the complete Arabic vocalized letter.
        const prev = spans[spans.length - 1];
        if (prev && prev.char !== ' ') {
          prev.origEnd = Math.max(prev.origEnd, origEnd);
        }
        continue;
      }

      if (ch === ARABIC_TATWEEL) {
        continue;
      }

      if (/\s/.test(ch)) {
        const prev = spans[spans.length - 1];
        if (!prev) {
          continue;
        }
        if (prev.char === ' ') {
          prev.origEnd = Math.max(prev.origEnd, origEnd);
        } else {
          spans.push({ char: ' ', origStart, origEnd });
        }
        continue;
      }

      // WHY PUSH ONE SPAN ENTRY PER UTF-16 CODE UNIT OF folded:
      // String.prototype.indexOf() returns UTF-16 code unit offsets. Pushing one span entry
      // per UTF-16 unit of astral-plane characters (such as emoji with length 2) keeps
      // spans.length === normalized.length identically while mapping both units to the full
      // [origStart, origEnd) codepoint span so highlight offsets never drift or split pairs.
      const folded = foldNormalizedChar(ch);
      for (let i = 0; i < folded.length; i++) {
        spans.push({
          char: folded[i]!,
          origStart,
          origEnd,
        });
      }
    }
  }

  // Trim trailing space span if present.
  while (spans.length > 0 && spans[spans.length - 1]?.char === ' ') {
    spans.pop();
  }

  const normalized = spans.map((s) => s.char).join('');
  return { normalized, spans };
}

function normalizeNeedle(text: string): string {
  return normalizeWithOriginSpans(text).normalized;
}

function extractSearchNeedles(rawQueryText: string, normalizedQueryText: string): string[] {
  const needles: string[] = [];

  // Extract double-quoted exact phrases first.
  const phraseRegex = /"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = phraseRegex.exec(rawQueryText)) !== null) {
    const phrase = normalizeNeedle(match[1] ?? '');
    if (phrase.length >= 2) {
      needles.push(phrase);
    }
  }

  // Extract individual normalized tokens (letters/numbers, length >= 2).
  const normalizedBase = normalizeNeedle(normalizedQueryText || rawQueryText);
  const rawTokens = normalizedBase
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);

  for (const token of rawTokens) {
    needles.push(token);
  }

  // Deduplicate and sort longest first so phrases and longer words take priority.
  return Array.from(new Set(needles)).sort((a, b) => b.length - a.length);
}

function isWordBoundaryChar(ch: string | undefined): boolean {
  if (!ch) {
    return true;
  }
  return !/[\p{L}\p{N}]/u.test(ch);
}

function mergeRanges(ranges: readonly SearchHighlightRange[]): SearchHighlightRange[] {
  if (ranges.length <= 1) {
    return [...ranges];
  }
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: SearchHighlightRange[] = [];

  for (const current of sorted) {
    const last = merged[merged.length - 1];
    if (!last || current.start > last.end) {
      merged.push({ start: current.start, end: current.end });
    } else {
      merged[merged.length - 1] = {
        start: last.start,
        end: Math.max(last.end, current.end),
      };
    }
  }
  return merged;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function clampWindowStart(content: string, index: number): number {
  let pos = Math.max(0, Math.min(index, content.length));
  if (pos > 0 && pos < content.length && isLowSurrogate(content.charCodeAt(pos))) {
    pos -= 1;
  }
  if (pos === 0) {
    return 0;
  }
  // Snap forward to next word boundary (within 24 chars) so we don't start mid-word.
  const limit = Math.min(content.length, pos + 24);
  if (!/\s/.test(content[pos - 1] ?? '') && !/\s/.test(content[pos] ?? '')) {
    for (let i = pos; i < limit; i++) {
      if (/\s/.test(content[i] ?? '')) {
        pos = i + 1;
        break;
      }
    }
  }
  while (pos < content.length && /\s/.test(content[pos] ?? '')) {
    pos += 1;
  }
  if (pos > 0 && pos < content.length && isLowSurrogate(content.charCodeAt(pos))) {
    pos += 1;
  }
  return pos;
}

function clampWindowEnd(content: string, index: number, minEnd: number): number {
  let pos = Math.max(minEnd, Math.min(index, content.length));
  if (pos > 0 && pos < content.length && isLowSurrogate(content.charCodeAt(pos))) {
    pos -= 1;
  }
  if (pos >= content.length) {
    return content.length;
  }
  // Snap backward to previous word boundary (within 24 chars) so we don't end mid-word.
  const floor = Math.max(minEnd, pos - 24);
  if (!/\s/.test(content[pos] ?? '') && !/\s/.test(content[pos - 1] ?? '')) {
    for (let i = pos; i > floor; i--) {
      if (/\s/.test(content[i - 1] ?? '')) {
        pos = i;
        break;
      }
    }
  }
  while (pos > minEnd && /\s/.test(content[pos - 1] ?? '')) {
    pos -= 1;
  }
  if (pos > 0 && pos < content.length && isLowSurrogate(content.charCodeAt(pos))) {
    pos -= 1;
  }
  return pos;
}

export interface SearchExcerptResult {
  readonly excerpt: string;
  readonly highlights: readonly SearchHighlightRange[];
}

export function buildSearchExcerpt(
  content: string,
  rawQueryText: string,
  normalizedQueryText: string,
  options?: {
    readonly maxChars?: number;
    readonly contextBeforeChars?: number;
  },
): SearchExcerptResult {
  const maxChars = options?.maxChars ?? SEARCH_CONFIG.excerptMaxChars;
  const contextBeforeChars = options?.contextBeforeChars ?? SEARCH_CONFIG.excerptContextBeforeChars;

  if (content.length === 0) {
    return { excerpt: '', highlights: [] };
  }

  const { normalized, spans } = normalizeWithOriginSpans(content);
  const needles = extractSearchNeedles(rawQueryText, normalizedQueryText);

  const rawRanges: SearchHighlightRange[] = [];
  for (const needle of needles) {
    let fromIndex = 0;
    while (fromIndex < normalized.length) {
      const idx = normalized.indexOf(needle, fromIndex);
      if (idx === -1) {
        break;
      }
      const endIdx = idx + needle.length;
      const beforeChar = idx > 0 ? normalized[idx - 1] : undefined;
      const afterChar = endIdx < normalized.length ? normalized[endIdx] : undefined;

      // For short tokens (2-3 chars), require word boundaries to avoid noisy substring highlights.
      const allowMatch =
        needle.length >= 4 || (isWordBoundaryChar(beforeChar) && isWordBoundaryChar(afterChar));

      if (allowMatch) {
        const startSpan = spans[idx];
        const endSpan = spans[endIdx - 1];
        if (startSpan && endSpan && endSpan.origEnd > startSpan.origStart) {
          rawRanges.push({
            start: startSpan.origStart,
            end: endSpan.origEnd,
          });
        }
      }
      fromIndex = idx + Math.max(1, needle.length);
    }
  }

  const mergedRanges = mergeRanges(rawRanges);

  let windowStart = 0;
  let windowEnd = content.length;

  if (content.length > maxChars) {
    if (mergedRanges.length > 0) {
      // Pick the window starting near a match that covers the densest cluster of highlights.
      let bestStart = mergedRanges[0]!.start;
      let bestScore = -1;

      for (let i = 0; i < mergedRanges.length; i++) {
        const candidateAnchor = mergedRanges[i]!.start;
        const candidateEnd = candidateAnchor + (maxChars - contextBeforeChars);
        let clusterScore = 0;
        for (let j = i; j < mergedRanges.length; j++) {
          const r = mergedRanges[j]!;
          if (r.start >= candidateEnd) {
            break;
          }
          clusterScore += 100 + (r.end - r.start);
        }
        if (clusterScore > bestScore) {
          bestScore = clusterScore;
          bestStart = candidateAnchor;
        }
      }

      const idealStart = Math.max(0, bestStart - contextBeforeChars);
      windowStart = idealStart === 0 ? 0 : clampWindowStart(content, idealStart);
      const rawEnd = Math.min(content.length, windowStart + maxChars);
      windowEnd =
        rawEnd >= content.length
          ? content.length
          : clampWindowEnd(content, rawEnd, windowStart + 1);
    } else {
      windowStart = 0;
      windowEnd = clampWindowEnd(content, maxChars, 1);
    }
  }

  const hasPrefix = windowStart > 0;
  const hasSuffix = windowEnd < content.length;
  const prefix = hasPrefix ? '...' : '';
  const suffix = hasSuffix ? '...' : '';
  const bodySlice = content.slice(windowStart, windowEnd);
  const excerpt = `${prefix}${bodySlice}${suffix}`;

  const bodyStartInExcerpt = prefix.length;
  const bodyEndInExcerpt = prefix.length + bodySlice.length;

  const adjustedHighlights: SearchHighlightRange[] = [];
  for (const range of mergedRanges) {
    if (range.end <= windowStart || range.start >= windowEnd) {
      continue;
    }
    const start = Math.max(bodyStartInExcerpt, range.start - windowStart + prefix.length);
    const end = Math.min(bodyEndInExcerpt, range.end - windowStart + prefix.length);
    if (end > start && start >= 0 && end <= excerpt.length) {
      adjustedHighlights.push({ start, end });
    }
  }

  return {
    excerpt,
    highlights: mergeRanges(adjustedHighlights),
  };
}
