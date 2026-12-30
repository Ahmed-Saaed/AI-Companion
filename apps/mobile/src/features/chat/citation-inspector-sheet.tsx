/**
 * WHY BOUNDED ScrollView (maxHeight: '75%') INSIDE @expo/ui BottomSheet:
 * Chunk excerpts can be up to ~700 tokens long. Wrapping the passage in a bounded ScrollView
 * keeps the sheet header and the "Open full note" CTA reachable on small Android screens
 * while letting the reader inspect the complete verbatim source text.
 */
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Bookmark } from 'lucide-react-native';
import type { MessageCitationDto } from '@ai-companion/shared';
import { formatNumber, isolateBidi } from '@/core/i18n';
import { useTheme } from '@/core/theme';
import { AppText, BottomSheet, Button, Surface } from '@/shared/ui';

export interface CitationInspectorSheetProps {
  readonly citation: MessageCitationDto | null;
  readonly onDismiss: () => void;
  readonly onOpenNote: (documentId: string) => void;
  readonly onSaveBookmark?: (citation: MessageCitationDto) => void;
}

export function CitationInspectorSheet({
  citation,
  onDismiss,
  onOpenNote,
  onSaveBookmark,
}: CitationInspectorSheetProps) {
  const { t } = useTranslation('chat');
  const { spacing } = useTheme();

  return (
    <BottomSheet
      isPresented={citation !== null}
      onDismiss={onDismiss}
      title={citation ? t('citation.inspectorTitle', { rank: formatNumber(citation.rank) }) : ''}
      testID="citation-inspector-sheet"
    >
      {citation ? (
        <View style={styles.container}>
          <View style={{ gap: spacing.xs }}>
            <AppText variant="label" color="inkPrimary" testID="citation-inspector-title">
              {isolateBidi(citation.documentTitle)}
            </AppText>
            {citation.sectionPath ? (
              <AppText variant="caption" color="inkSecondary" testID="citation-inspector-section">
                {t('citation.sectionLabel')}: {isolateBidi(citation.sectionPath)}
              </AppText>
            ) : null}
            {citation.pageNumber !== null ? (
              <AppText variant="caption" color="inkSecondary" testID="citation-inspector-page">
                {citation.pageEnd !== null && citation.pageEnd > citation.pageNumber
                  ? t('citation.pageRangeLabel', {
                      start: formatNumber(citation.pageNumber),
                      end: formatNumber(citation.pageEnd),
                    })
                  : t('citation.pageLabel', { page: formatNumber(citation.pageNumber) })}
              </AppText>
            ) : null}
          </View>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={{ paddingVertical: spacing.xs }}
            testID="citation-inspector-excerpt-scroll"
          >
            <Surface variant="subtle" padding="md">
              <AppText variant="body" color="inkPrimary" testID="citation-inspector-excerpt">
                {citation.excerpt}
              </AppText>
            </Surface>
          </ScrollView>

          <View style={{ gap: spacing.sm }}>
            {onSaveBookmark ? (
              <Button
                variant="secondary"
                leadingIcon={Bookmark}
                label={t('citation.saveBookmark')}
                onPress={() => {
                  const target = citation;
                  onDismiss();
                  onSaveBookmark(target);
                }}
                testID="citation-save-bookmark-button"
              />
            ) : null}

            <Button
              variant="primary"
              trailingIcon={ArrowUpRight}
              label={t('citation.openNote')}
              onPress={() => {
                const docId = citation.documentId;
                onDismiss();
                onOpenNote(docId);
              }}
              testID="citation-open-note-button"
            />
          </View>
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    maxHeight: '75%',
    gap: 12,
  },
  scrollArea: {
    flexShrink: 1,
  },
});
