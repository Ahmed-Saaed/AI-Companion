/**
 * WHY A HEADING AWARE, OFFSET PRESERVING CHUNKER:
 * Citations must point at the exact passage a user can inspect. Every chunk is therefore a
 * CONTIGUOUS slice of the BOM stripped, LF normalized text, so `char_start`/`char_end`
 * (0 based UTF 16) and `lineStart`/`lineEnd` (1 based, inclusive) always reproduce
 * `content` exactly. Overlap is made of whole trailing units (never synthetic text) and is
 * reset at heading boundaries so a new section never starts with the previous section's tail.
 * Markdown `#` parsing is only enabled for `md` and is ignored inside fenced code blocks.
 */
import { Injectable } from '@nestjs/common';
import { getEncoding, type Tiktoken } from 'js-tiktoken';
import { SYSTEM_LIMITS, type NoteUploadFormat } from '@ai-companion/shared';
import type { ExtractedDocumentSegment } from '../../infrastructure/ports/index.js';

export interface NoteChunk {
  readonly ordinal: number;
  readonly content: string;
  readonly tokenCount: number;
  readonly sectionPath: string | null;
  readonly charStart: number;
  readonly charEnd: number;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly headingLevel: number | null;
}

export interface BookChunk {
  readonly ordinal: number;
  readonly content: string;
  readonly tokenCount: number;
  readonly pageNumber: number | null;
  readonly pageEnd: number | null;
  readonly chapterIndex: number | null;
  readonly chapterTitle: string | null;
  readonly spineHref: string | null;
  readonly sectionPath: string | null;
  readonly charStart: number;
  readonly charEnd: number;
}

interface Unit {
  readonly start: number;
  readonly end: number;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly sectionPath: string | null;
  readonly headingLevel: number | null;
  readonly isHeading: boolean;
}

const HEADING_REGEX = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t#]*$/;
const FENCE_REGEX = /^ {0,3}(```|~~~)/;

export interface ChunkerOptions {
  readonly targetTokens?: number;
  readonly overlapTokens?: number;
  readonly hardCapTokens?: number;
}

@Injectable()
export class MarkdownChunkerService {
  private encoder: Tiktoken | null = null;

  private enc(): Tiktoken {
    this.encoder ??= getEncoding('cl100k_base');
    return this.encoder;
  }

  countTokens(text: string): number {
    return this.enc().encode(text).length;
  }

  chunk(text: string, format: NoteUploadFormat, options: ChunkerOptions = {}): NoteChunk[] {
    const target = options.targetTokens ?? SYSTEM_LIMITS.chunkTargetTokens;
    const overlap = options.overlapTokens ?? SYSTEM_LIMITS.chunkOverlapTokens;
    const hardCap = options.hardCapTokens ?? SYSTEM_LIMITS.chunkHardCapTokens;

    const units = this.splitOversized(this.buildUnits(text, format), text, hardCap);
    const chunks: NoteChunk[] = [];
    let current: Unit[] = [];

    const sliceOf = (list: readonly Unit[]): string => {
      const first = list[0];
      const last = list[list.length - 1];
      return first && last ? text.slice(first.start, last.end) : '';
    };

    const flush = (): void => {
      const first = current[0];
      const last = current[current.length - 1];
      if (!first || !last) {
        return;
      }
      const content = text.slice(first.start, last.end);
      if (content.trim().length === 0) {
        current = [];
        return;
      }
      const headingUnit = current.find((u) => u.isHeading);
      chunks.push({
        ordinal: chunks.length,
        content,
        tokenCount: this.countTokens(content),
        sectionPath: first.sectionPath,
        charStart: first.start,
        charEnd: last.end,
        lineStart: first.lineStart,
        lineEnd: last.lineEnd,
        headingLevel: headingUnit?.headingLevel ?? first.headingLevel,
      });
    };

    let newUnitsInCurrent = 0;
    for (const unit of units) {
      if (current.length > 0) {
        const candidateTokens = this.countTokens(sliceOf([...current, unit]));
        const boundary = unit.isHeading && newUnitsInCurrent > 0;
        if (boundary || candidateTokens > target) {
          flush();
          const carried = boundary ? [] : this.pickOverlap(current, text, overlap);
          // Drop overlap if it would push the first new unit past the hard cap.
          const withOverlap = [...carried, unit];
          current =
            carried.length > 0 && this.countTokens(sliceOf(withOverlap)) > hardCap ? [] : carried;
          newUnitsInCurrent = 0;
        }
      }
      current.push(unit);
      newUnitsInCurrent += 1;
    }
    if (newUnitsInCurrent > 0) {
      flush();
    }
    return chunks;
  }

  /**
   * WHY INCREMENTAL BOUNDED-COST BOOK CHUNKING:
   * An 800-page PDF can produce thousands of paragraphs. Pre-counting token lengths per
   * atomic paragraph/sentence unit once keeps assembly O(N) instead of re-encoding growing
   * slices on every unit, while respecting chapter boundaries (never crossing chapterIndex),
   * allowing PDF chunks to span pages within a chapter (recording pageNumber = start page
   * and pageEnd = end page), and maintaining 0-based global charStart/charEnd offsets.
   */
  chunkBookSegments(
    segments: readonly ExtractedDocumentSegment[],
    options: ChunkerOptions = {},
  ): BookChunk[] {
    const target = options.targetTokens ?? SYSTEM_LIMITS.chunkTargetTokens;
    const overlap = options.overlapTokens ?? SYSTEM_LIMITS.chunkOverlapTokens;
    const hardCap = options.hardCapTokens ?? SYSTEM_LIMITS.chunkHardCapTokens;

    interface BookUnit {
      readonly text: string;
      readonly tokens: number;
      readonly pageNumber: number | null;
      readonly chapterIndex: number | null;
      readonly chapterTitle: string | null;
      readonly spineHref: string | null;
      readonly sectionPath: string | null;
      readonly charStart: number;
      readonly charEnd: number;
    }

    const atomicUnits: BookUnit[] = [];

    const pushOversizedText = (
      base: Omit<BookUnit, 'text' | 'tokens' | 'charStart' | 'charEnd'>,
      rawText: string,
      baseCharStart: number,
    ): void => {
      const trimmed = rawText.trim();
      if (trimmed.length === 0) {
        return;
      }
      const leadingOffset = rawText.indexOf(trimmed);
      const start = baseCharStart + (leadingOffset >= 0 ? leadingOffset : 0);
      const end = start + trimmed.length;
      const tokens = this.countTokens(trimmed);
      if (tokens <= hardCap) {
        atomicUnits.push({ ...base, text: trimmed, tokens, charStart: start, charEnd: end });
        return;
      }

      // Split by sentences first, then newlines, then binary-search hard token windows.
      const strategies: RegExp[] = [/(?<=[.!?؟۔])\s+/g, /\n/g];
      for (const regex of strategies) {
        const parts = this.partsFromRegex(trimmed, regex);
        if (parts.length > 1) {
          for (const part of parts) {
            const sub = trimmed.slice(part.start, part.end);
            pushOversizedText(base, sub, start + part.start);
          }
          return;
        }
      }

      let cursor = 0;
      while (cursor < trimmed.length) {
        let lo = cursor + 1;
        let hi = trimmed.length;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (this.countTokens(trimmed.slice(cursor, mid)) <= hardCap) {
            lo = mid;
          } else {
            hi = mid - 1;
          }
        }
        let cut = lo;
        const code = trimmed.charCodeAt(cut - 1);
        if (code >= 0xd800 && code <= 0xdbff && cut < trimmed.length) {
          cut -= 1;
        }
        const piece = trimmed.slice(cursor, cut);
        atomicUnits.push({
          ...base,
          text: piece,
          tokens: this.countTokens(piece),
          charStart: start + cursor,
          charEnd: start + cut,
        });
        cursor = cut;
      }
    };

    for (const seg of segments) {
      if (seg.text.trim().length === 0) {
        continue;
      }
      const paraParts = this.partsFromRegex(seg.text, /\n{2,}/g);
      const base = {
        pageNumber: seg.pageNumber,
        chapterIndex: seg.chapterIndex,
        chapterTitle: seg.chapterTitle,
        spineHref: seg.spineHref,
        sectionPath: seg.sectionPath,
      };
      if (paraParts.length === 0) {
        pushOversizedText(base, seg.text, seg.charStart);
      } else {
        for (const part of paraParts) {
          pushOversizedText(base, seg.text.slice(part.start, part.end), seg.charStart + part.start);
        }
      }
    }

    const chunks: BookChunk[] = [];
    let current: BookUnit[] = [];
    let currentTokens = 0;
    let newUnitsInCurrent = 0;

    const flush = (): void => {
      const first = current[0];
      const last = current[current.length - 1];
      if (!first || !last) {
        current = [];
        currentTokens = 0;
        return;
      }
      const content = current.map((u) => u.text).join('\n\n');
      if (content.trim().length === 0) {
        current = [];
        currentTokens = 0;
        return;
      }
      const pageNumber = first.pageNumber;
      const lastPage = last.pageNumber;
      const pageEnd =
        pageNumber !== null && lastPage !== null && lastPage >= pageNumber ? lastPage : pageNumber;

      chunks.push({
        ordinal: chunks.length,
        content,
        tokenCount: this.countTokens(content),
        pageNumber,
        pageEnd,
        chapterIndex: first.chapterIndex,
        chapterTitle: first.chapterTitle,
        spineHref: first.spineHref,
        sectionPath: first.sectionPath,
        charStart: first.charStart,
        charEnd: last.charEnd,
      });
    };

    const pickBookOverlap = (
      previous: readonly BookUnit[],
    ): { units: BookUnit[]; tokens: number } => {
      if (overlap <= 0) {
        return { units: [], tokens: 0 };
      }
      const picked: BookUnit[] = [];
      let total = 0;
      for (let i = previous.length - 1; i >= 1; i -= 1) {
        const unit = previous[i];
        if (!unit) {
          break;
        }
        if (total + unit.tokens > overlap) {
          break;
        }
        picked.unshift(unit);
        total += unit.tokens;
      }
      return { units: picked, tokens: total };
    };

    for (const unit of atomicUnits) {
      const prev = current[current.length - 1];
      const chapterBoundary = prev !== undefined && prev.chapterIndex !== unit.chapterIndex;
      const separatorOverhead = current.length > 0 ? 1 : 0;

      if (
        current.length > 0 &&
        (chapterBoundary || currentTokens + unit.tokens + separatorOverhead > target)
      ) {
        flush();
        if (chapterBoundary) {
          current = [];
          currentTokens = 0;
        } else {
          const carried = pickBookOverlap(current);
          if (carried.units.length > 0 && carried.tokens + unit.tokens + 1 <= hardCap) {
            current = [...carried.units];
            currentTokens = carried.tokens;
          } else {
            current = [];
            currentTokens = 0;
          }
        }
        newUnitsInCurrent = 0;
      }

      current.push(unit);
      currentTokens += unit.tokens + (current.length > 1 ? 1 : 0);
      newUnitsInCurrent += 1;
    }

    if (newUnitsInCurrent > 0) {
      flush();
    }

    return chunks;
  }

  private pickOverlap(previous: readonly Unit[], text: string, overlapTokens: number): Unit[] {
    if (overlapTokens <= 0) {
      return [];
    }
    const picked: Unit[] = [];
    for (let i = previous.length - 1; i >= 1; i -= 1) {
      const unit = previous[i];
      if (!unit || unit.isHeading) {
        break;
      }
      const candidate = [unit, ...picked];
      const first = candidate[0];
      const last = candidate[candidate.length - 1];
      if (!first || !last) {
        break;
      }
      if (this.countTokens(text.slice(first.start, last.end)) > overlapTokens) {
        break;
      }
      picked.unshift(unit);
    }
    return picked;
  }

  private buildUnits(text: string, format: NoteUploadFormat): Unit[] {
    const units: Unit[] = [];
    const headingStack: { level: number; title: string }[] = [];
    let inFence = false;
    let offset = 0;
    let lineNumber = 0;
    let para: { start: number; end: number; lineStart: number; lineEnd: number } | null = null;

    const sectionPath = (): string | null =>
      headingStack.length === 0 ? null : headingStack.map((h) => h.title).join(' > ');

    const closeParagraph = (): void => {
      if (para) {
        units.push({
          ...para,
          sectionPath: sectionPath(),
          headingLevel: headingStack[headingStack.length - 1]?.level ?? null,
          isHeading: false,
        });
        para = null;
      }
    };

    for (const rawLine of text.split('\n')) {
      lineNumber += 1;
      const lineStart = offset;
      const lineEnd = offset + rawLine.length;
      offset = lineEnd + 1;

      if (format === 'md' && FENCE_REGEX.test(rawLine)) {
        inFence = !inFence;
      }
      const headingMatch = format === 'md' && !inFence ? HEADING_REGEX.exec(rawLine) : null;

      if (headingMatch) {
        closeParagraph();
        const level = (headingMatch[1] ?? '#').length;
        const title = (headingMatch[2] ?? '').trim();
        while (
          headingStack.length > 0 &&
          (headingStack[headingStack.length - 1]?.level ?? 0) >= level
        ) {
          headingStack.pop();
        }
        headingStack.push({ level, title });
        units.push({
          start: lineStart,
          end: lineEnd,
          lineStart: lineNumber,
          lineEnd: lineNumber,
          sectionPath: sectionPath(),
          headingLevel: level,
          isHeading: true,
        });
        continue;
      }

      if (rawLine.trim().length === 0 && !inFence) {
        closeParagraph();
        continue;
      }

      if (para) {
        para.end = lineEnd;
        para.lineEnd = lineNumber;
      } else {
        para = { start: lineStart, end: lineEnd, lineStart: lineNumber, lineEnd: lineNumber };
      }
    }
    closeParagraph();
    return units;
  }

  /** Splits any unit above the hard cap by sentences, then lines, then raw character windows. */
  private splitOversized(units: readonly Unit[], text: string, hardCap: number): Unit[] {
    const out: Unit[] = [];
    for (const unit of units) {
      if (this.countTokens(text.slice(unit.start, unit.end)) <= hardCap) {
        out.push(unit);
        continue;
      }
      for (const piece of this.splitBySeparators(unit, text, hardCap)) {
        out.push(piece);
      }
    }
    return out;
  }

  private splitBySeparators(unit: Unit, text: string, hardCap: number): Unit[] {
    const slice = text.slice(unit.start, unit.end);
    const strategies: RegExp[] = [/(?<=[.!?؟۔])\s+/g, /\n/g];
    for (const regex of strategies) {
      const parts = this.partsFromRegex(slice, regex);
      if (parts.length > 1) {
        const mapped = parts.flatMap((p) =>
          this.toUnit(unit, text, p.start, p.end, hardCap, regex === strategies[1]),
        );
        return mapped;
      }
    }
    return this.hardWindowSplit(unit, text, unit.start, unit.end, hardCap);
  }

  private toUnit(
    parent: Unit,
    text: string,
    relStart: number,
    relEnd: number,
    hardCap: number,
    lastStrategy: boolean,
  ): Unit[] {
    const start = parent.start + relStart;
    const end = parent.start + relEnd;
    const piece: Unit = {
      ...parent,
      start,
      end,
      lineStart: parent.lineStart + countNewlines(text, parent.start, start),
      lineEnd: parent.lineStart + countNewlines(text, parent.start, end),
      isHeading: false,
    };
    if (this.countTokens(text.slice(start, end)) <= hardCap) {
      return [piece];
    }
    return lastStrategy
      ? this.hardWindowSplit(piece, text, start, end, hardCap)
      : this.splitBySeparators(piece, text, hardCap);
  }

  private partsFromRegex(slice: string, regex: RegExp): { start: number; end: number }[] {
    const parts: { start: number; end: number }[] = [];
    let last = 0;
    for (const match of slice.matchAll(regex)) {
      const idx = match.index ?? 0;
      if (idx > last) {
        parts.push({ start: last, end: idx });
      }
      last = idx + match[0].length;
    }
    if (last < slice.length) {
      parts.push({ start: last, end: slice.length });
    }
    return parts;
  }

  private hardWindowSplit(
    parent: Unit,
    text: string,
    start: number,
    end: number,
    hardCap: number,
  ): Unit[] {
    const out: Unit[] = [];
    let cursor = start;
    while (cursor < end) {
      // Binary search the largest window that stays under the hard cap.
      let lo = cursor + 1;
      let hi = end;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (this.countTokens(text.slice(cursor, mid)) <= hardCap) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      // Never split a UTF-16 surrogate pair.
      let cut = lo;
      const code = text.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff && cut < end) {
        cut -= 1;
      }
      out.push({
        ...parent,
        start: cursor,
        end: cut,
        lineStart: parent.lineStart + countNewlines(text, parent.start, cursor),
        lineEnd: parent.lineStart + countNewlines(text, parent.start, cut),
        isHeading: false,
      });
      cursor = cut;
    }
    return out;
  }
}

function countNewlines(text: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i += 1) {
    if (text.charCodeAt(i) === 10) {
      n += 1;
    }
  }
  return n;
}
