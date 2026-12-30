/**
 * WHY PURE SEARCH HELPERS LIVE WITHOUT REACT-NATIVE IMPORTS:
 * Keeping excerpt highlight slicing, draft append logic, and Ask-in-chat prompt formatting
 * in pure TypeScript lets Node Vitest verify UTF-16 highlight bounds, Arabic RTL text
 * safety, and non-destructive draft appending without Flow/native runtime overhead.
 */
import type { SearchHighlightRange, SearchHitDto, SupportedUiLanguage } from '@ai-companion/shared';

export interface HighlightSegment {
  readonly text: string;
  readonly highlighted: boolean;
}

/**
 * Safely partitions an excerpt string into plain and highlighted runs using validated
 * UTF-16 [start, end) ranges. Never throws or duplicates characters even if ranges
 * overlap or exceed bounds.
 */
export function sliceHighlightedExcerpt(
  excerpt: string,
  highlights: readonly SearchHighlightRange[],
): HighlightSegment[] {
  if (excerpt.length === 0) {
    return [];
  }
  if (highlights.length === 0) {
    return [{ text: excerpt, highlighted: false }];
  }

  const valid = highlights
    .map((r) => ({
      start: Math.max(0, Math.min(r.start, excerpt.length)),
      end: Math.max(0, Math.min(r.end, excerpt.length)),
    }))
    .filter((r) => r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (valid.length === 0) {
    return [{ text: excerpt, highlighted: false }];
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;

  for (const range of valid) {
    const start = Math.max(cursor, range.start);
    if (start >= range.end) {
      continue;
    }
    if (start > cursor) {
      segments.push({ text: excerpt.slice(cursor, start), highlighted: false });
    }
    segments.push({ text: excerpt.slice(start, range.end), highlighted: true });
    cursor = range.end;
  }

  if (cursor < excerpt.length) {
    segments.push({ text: excerpt.slice(cursor), highlighted: false });
  }

  return segments;
}

/**
 * Appends a passage prompt below any existing unsent draft without overwriting it.
 */
export function appendPassagePromptToDraft(existingDraft: string, prompt: string): string {
  const trimmedExisting = existingDraft.trimEnd();
  if (trimmedExisting.length === 0) {
    return prompt;
  }
  return `${trimmedExisting}\n\n${prompt}`;
}

export function buildAskInChatPrompt(
  hit: Pick<SearchHitDto, 'documentTitle' | 'sectionPath' | 'chapterTitle' | 'pageNumber'>,
  language: SupportedUiLanguage,
): string {
  const locationParts: string[] = [];
  if (hit.sectionPath) {
    locationParts.push(hit.sectionPath);
  } else if (hit.chapterTitle) {
    locationParts.push(hit.chapterTitle);
  }
  if (hit.pageNumber !== null) {
    locationParts.push(language === 'ar' ? `ص ${hit.pageNumber}` : `p. ${hit.pageNumber}`);
  }
  const locationSuffix = locationParts.length > 0 ? ` (${locationParts.join(' · ')})` : '';

  if (language === 'ar') {
    return `اشرح هذا المقطع من "${hit.documentTitle}"${locationSuffix} ولخص أفكاره الأساسية:`;
  }
  return `Explain this passage from "${hit.documentTitle}"${locationSuffix} and summarize its key ideas:`;
}
