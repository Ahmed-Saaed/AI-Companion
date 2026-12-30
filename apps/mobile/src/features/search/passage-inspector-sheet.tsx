/**
 * WHY PASSAGE INSPECTOR USES ALREADY-LOADED hit.content WITH BOUNDED ScrollView:
 * SearchHitDto carries full chunk content so opening the Passage Inspector needs zero
 * extra network fetches, works smoothly on slow connections, and keeps the three actions
 * (Jump to source, Save bookmark, Ask in chat) reachable on small screens.
 */
import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Bookmark, Check, MessageSquare } from 'lucide-react-native';
import type { SearchHitDto } from '@ai-companion/shared';
import { formatNumber, isolateBidi } from '@/core/i18n';
import { useTheme } from '@/core/theme';
import { AppText, BottomSheet, Button, Surface } from '@/shared/ui';

export interface PassageInspectorSheetProps {
  readonly hit: SearchHitDto | null;
  readonly isArchived: boolean;
  readonly isOffline: boolean;
  readonly isSavingBookmark: boolean;
  readonly bookmarkState: 'idle' | 'saved' | 'already_saved';
  readonly onDismiss: () => void;
  readonly onJumpToSource: (hit: SearchHitDto) => void;
  readonly onSaveBookmark: (hit: SearchHitDto) => void;
  readonly onAskInChat: (hit: SearchHitDto) => void;
}

export function PassageInspectorSheet({
  hit,
  isArchived,
  isOffline,
  isSavingBookmark,
  bookmarkState,
  onDismiss,
  onJumpToSource,
  onSaveBookmark,
  onAskInChat,
}: PassageInspectorSheetProps) {
  const { t } = useTranslation('search');
  const { spacing } = useTheme();

  const provenanceParts: string[] = [];
  if (hit) {
    if (hit.chapterTitle) {
      provenanceParts.push(isolateBidi(hit.chapterTitle));
    } else if (hit.sectionPath) {
      provenanceParts.push(isolateBidi(hit.sectionPath));
    }
    if (hit.pageNumber !== null) {
      provenanceParts.push(
        hit.pageEnd !== null && hit.pageEnd > hit.pageNumber
          ? t('inspector.pageRange', {
              start: formatNumber(hit.pageNumber),
              end: formatNumber(hit.pageEnd),
            })
          : t('inspector.page', { page: formatNumber(hit.pageNumber) }),
      );
    }
    provenanceParts.push(hit.documentFormat.toUpperCase());
    provenanceParts.push(t(`matchTypes.${hit.matchType}`));
  }

  return (
    <BottomSheet
      isPresented={hit !== null}
      onDismiss={onDismiss}
      title={t('inspector.title')}
      testID="passage-inspector-sheet"
    >
      {hit ? (
        <View style={styles.container}>
          <View style={{ gap: spacing.xs }}>
            <AppText variant="label" color="inkPrimary" testID="passage-inspector-doc-title">
              {isolateBidi(hit.documentTitle)}
            </AppText>
            {provenanceParts.length > 0 ? (
              <AppText variant="caption" color="inkSecondary" testID="passage-inspector-provenance">
                {provenanceParts.join(' · ')}
              </AppText>
            ) : null}
          </View>

          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={{ paddingVertical: spacing.xs }}
            testID="passage-inspector-content-scroll"
          >
            <Surface variant="subtle" padding="md">
              <AppText variant="body" color="inkPrimary" testID="passage-inspector-content">
                {hit.content}
              </AppText>
            </Surface>
          </ScrollView>

          <View style={{ gap: spacing.sm }}>
            <Button
              variant="primary"
              fullWidth
              trailingIcon={ArrowUpRight}
              label={t('inspector.jumpToSource')}
              onPress={() => {
                const target = hit;
                onDismiss();
                onJumpToSource(target);
              }}
              testID="passage-jump-to-source-button"
            />

            <Button
              variant="secondary"
              fullWidth
              leadingIcon={bookmarkState === 'idle' ? Bookmark : Check}
              label={
                bookmarkState === 'saved'
                  ? t('inspector.savedBookmark')
                  : bookmarkState === 'already_saved'
                    ? t('inspector.alreadyBookmarked')
                    : t('inspector.saveBookmark')
              }
              disabled={isOffline || isSavingBookmark || bookmarkState !== 'idle'}
              loading={isSavingBookmark}
              onPress={() => onSaveBookmark(hit)}
              testID="passage-save-bookmark-button"
            />

            {!isArchived ? (
              <Button
                variant="secondary"
                fullWidth
                leadingIcon={MessageSquare}
                label={t('inspector.askInChat')}
                disabled={isOffline}
                onPress={() => {
                  const target = hit;
                  onDismiss();
                  onAskInChat(target);
                }}
                testID="passage-ask-in-chat-button"
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    maxHeight: '80%',
    gap: 12,
  },
  scrollArea: {
    flexShrink: 1,
  },
});
