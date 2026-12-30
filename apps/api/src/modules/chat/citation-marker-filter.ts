/**
 * WHY STREAMING CITATION VERIFICATION + 24-CHAR OPENING SENTINEL BUFFER:
 * 1. The model may emit `[INSUFFICIENT_EVIDENCE]` across multiple tiny tokens (`[`, `INSUFF`,
 *    `ICIENT_EVIDENCE]`). Buffering up to the first 24 characters lets us intercept the
 *    sentinel cleanly without ever leaking a raw bracket token to the mobile UI, replacing it
 *    with a calm localized refusal and zero citations.
 * 2. The model may hallucinate out-of-range citation numbers like `[99]` or split `[1, 2]`
 *    across token chunks. Scanning brackets across chunk boundaries verifies every rank
 *    against `1..maxValidRank`, strips invalid markers (cleaning stray spaces), and triggers
 *    deduplicated live `citation` SSE events only for verified sources.
 */
import type { SupportedUiLanguage } from '@ai-companion/shared';

const INSUFFICIENT_SENTINEL = '[INSUFFICIENT_EVIDENCE]';
const OPENING_BUFFER_LIMIT = 24;
const MAX_BRACKET_BUFFER_CHARS = 32;

const SINGLE_OR_MULTI_CITATION_REGEX = /^\[\s*(\d+(?:\s*,\s*\d+)*)\s*\]$/;

export function getInsufficientEvidenceMessage(language: SupportedUiLanguage): string {
  if (language === 'ar') {
    return 'لا تتوفر أدلة كافية في ملاحظاتك المفهرسة داخل هذه المساحة للإجابة عن هذا السؤال بدقة. جرّب إضافة ملاحظات ذات صلة أو إعادة صياغة سؤالك.';
  }
  return 'I could not find enough supporting evidence in your indexed notes in this space to answer that reliably. Try adding relevant notes or rephrasing your question.';
}

export class CitationMarkerFilter {
  private openingBuffer = '';
  private openingResolved = false;
  private bracketBuffer = '';
  private insufficientEvidence = false;
  private readonly verifiedRankSet = new Set<number>();
  private readonly verifiedRankOrder: number[] = [];
  private emittedChunks: string[] = [];

  constructor(
    private readonly maxValidRank: number,
    private readonly language: SupportedUiLanguage,
    private readonly onVerifiedCitation: (rank: number) => void,
  ) {}

  get isInsufficientEvidence(): boolean {
    return this.insufficientEvidence;
  }

  get verifiedRanks(): readonly number[] {
    return this.verifiedRankOrder;
  }

  get fullText(): string {
    return this.emittedChunks.join('');
  }

  push(delta: string): string {
    if (this.insufficientEvidence || delta.length === 0) {
      return '';
    }

    if (!this.openingResolved) {
      this.openingBuffer += delta;
      const trimmedStart = this.openingBuffer.trimStart();

      if (trimmedStart.startsWith(INSUFFICIENT_SENTINEL)) {
        this.openingResolved = true;
        this.insufficientEvidence = true;
        this.openingBuffer = '';
        const refusal = getInsufficientEvidenceMessage(this.language);
        this.emittedChunks = [refusal];
        return refusal;
      }

      // If trimmedStart could still be a prefix of [INSUFFICIENT_EVIDENCE] and we haven't
      // exceeded 24 chars, keep buffering so we never leak a partial sentinel.
      if (
        this.openingBuffer.length < OPENING_BUFFER_LIMIT &&
        (trimmedStart.length === 0 || INSUFFICIENT_SENTINEL.startsWith(trimmedStart))
      ) {
        return '';
      }

      this.openingResolved = true;
      const toProcess = this.openingBuffer;
      this.openingBuffer = '';
      return this.processText(toProcess);
    }

    return this.processText(delta);
  }

  flush(): string {
    if (this.insufficientEvidence) {
      return '';
    }

    let out = '';
    if (!this.openingResolved) {
      this.openingResolved = true;
      const trimmedStart = this.openingBuffer.trimStart();
      if (trimmedStart.startsWith(INSUFFICIENT_SENTINEL)) {
        this.insufficientEvidence = true;
        this.openingBuffer = '';
        const refusal = getInsufficientEvidenceMessage(this.language);
        this.emittedChunks = [refusal];
        return refusal;
      }
      const pending = this.openingBuffer;
      this.openingBuffer = '';
      if (pending.length > 0) {
        out += this.processText(pending);
      }
    }

    if (this.bracketBuffer.length > 0) {
      const leftover = this.bracketBuffer;
      this.bracketBuffer = '';
      out += leftover;
      this.emittedChunks.push(leftover);
    }

    return out;
  }

  private processText(text: string): string {
    let output = '';

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i]!;

      if (this.bracketBuffer.length > 0) {
        this.bracketBuffer += ch;

        if (ch === ']') {
          const resolved = this.resolveBracket(this.bracketBuffer);
          this.bracketBuffer = '';
          if (resolved.length === 0) {
            // Clean stray space immediately before a stripped citation marker if the next char
            // is punctuation or space, avoiding ugly "word ." or "word  next".
            output = this.trimTrailingSpaceIfStripped(output);
          } else {
            output += resolved;
          }
          continue;
        }

        // Abort bracket buffering if it cannot possibly be a numeric citation list.
        if (
          this.bracketBuffer.length > MAX_BRACKET_BUFFER_CHARS ||
          !/^\[[\d,\s]*$/.test(this.bracketBuffer)
        ) {
          output += this.bracketBuffer;
          this.bracketBuffer = '';
        }
        continue;
      }

      if (ch === '[') {
        this.bracketBuffer = '[';
      } else {
        output += ch;
      }
    }

    if (output.length > 0) {
      this.emittedChunks.push(output);
    }
    return output;
  }

  private trimTrailingSpaceIfStripped(currentOutput: string): string {
    if (currentOutput.endsWith(' ')) {
      return currentOutput.slice(0, -1);
    }
    return currentOutput;
  }

  private resolveBracket(token: string): string {
    const match = SINGLE_OR_MULTI_CITATION_REGEX.exec(token);
    if (!match) {
      return token;
    }

    const rawNums = match[1]!.split(',').map((part) => Number.parseInt(part.trim(), 10));
    const validNums: number[] = [];

    for (const num of rawNums) {
      if (Number.isInteger(num) && num >= 1 && num <= this.maxValidRank) {
        validNums.push(num);
        if (!this.verifiedRankSet.has(num)) {
          this.verifiedRankSet.add(num);
          this.verifiedRankOrder.push(num);
          this.onVerifiedCitation(num);
        }
      }
    }

    if (validNums.length === 0) {
      return '';
    }
    return `[${validNums.join(', ')}]`;
  }
}
