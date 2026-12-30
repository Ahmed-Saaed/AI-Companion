export interface InlineCitationSegment {
  readonly type: 'text' | 'citation';
  readonly value: string;
  readonly rank?: number;
}

const INLINE_CITATION_TOKEN_REGEX = /(\[\d+(?:\s*,\s*\d+)*\])/g;

/**
 * Pure parser splitting assistant text into plain text segments and clickable citation rank links.
 * Kept free of React Native imports so Node Vitest unit tests can verify citation parsing directly.
 */
export function parseInlineCitationSegments(
  content: string,
  validRanks: ReadonlySet<number>,
): InlineCitationSegment[] {
  const parts = content.split(INLINE_CITATION_TOKEN_REGEX);
  const segments: InlineCitationSegment[] = [];

  for (const part of parts) {
    if (part.length === 0) {
      continue;
    }
    if (part.startsWith('[') && part.endsWith(']')) {
      const inner = part.slice(1, -1);
      const nums = inner
        .split(',')
        .map((n) => Number.parseInt(n.trim(), 10))
        .filter((n) => Number.isInteger(n) && validRanks.has(n));

      if (nums.length > 0) {
        nums.forEach((rank, idx) => {
          if (idx > 0) {
            segments.push({ type: 'text', value: ' ' });
          }
          segments.push({ type: 'citation', value: `[${rank}]`, rank });
        });
        continue;
      }
    }
    segments.push({ type: 'text', value: part });
  }

  return segments;
}
