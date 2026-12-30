/**
 * WHY INLINE CLICKABLE [1] LINKS PAIRED WITH CitationChip ROWS:
 * Readers verify factual claims directly in context by tapping inline `[1]` markers inside
 * the assistant's prose, while CitationChip rows below the bubble offer a 48dp accessible
 * summary of every cited source. Both open the exact same CitationInspectorSheet.
 */
import React from 'react';
import { Text } from 'react-native';
import type { MessageCitationDto } from '@ai-companion/shared';
import { useTheme } from '@/core/theme';
import { AppText } from '@/shared/ui';
import { parseInlineCitationSegments, type InlineCitationSegment } from './inline-citation-parser';

export { parseInlineCitationSegments, type InlineCitationSegment };

export interface InlineCitedTextProps {
  readonly content: string;
  readonly citations: readonly MessageCitationDto[];
  readonly onPressCitation: (citation: MessageCitationDto) => void;
  readonly testID?: string;
}

export function InlineCitedText({
  content,
  citations,
  onPressCitation,
  testID,
}: InlineCitedTextProps) {
  const { colors } = useTheme();
  const byRank = new Map(citations.map((c) => [c.rank, c]));
  const validRanks = new Set(byRank.keys());
  const segments = parseInlineCitationSegments(content, validRanks);

  return (
    <AppText variant="body" color="inkPrimary" testID={testID}>
      {segments.map((seg, idx) => {
        if (seg.type === 'citation' && seg.rank !== undefined) {
          const citation = byRank.get(seg.rank);
          if (citation) {
            return (
              <Text
                key={`cit-${idx}-${seg.rank}`}
                accessibilityRole="link"
                onPress={() => onPressCitation(citation)}
                style={{
                  color: colors.accentPrimary,
                  fontWeight: '700',
                  textDecorationLine: 'underline',
                }}
              >
                {seg.value}
              </Text>
            );
          }
        }
        return <React.Fragment key={`txt-${idx}`}>{seg.value}</React.Fragment>;
      })}
    </AppText>
  );
}
