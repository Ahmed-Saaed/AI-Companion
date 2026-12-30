import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Pencil, Trash2 } from 'lucide-react-native';
import type { MessageCitationDto, SavedItemDto } from '@ai-companion/shared';
import { formatDate, formatNumber, isolateBidi } from '@/core/i18n';
import { useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { CitationInspectorSheet } from '@/features/chat/citation-inspector-sheet';
import { useListSpacesQuery } from '@/features/spaces/spaces.api';
import {
  AppHeader,
  AppText,
  Button,
  CitationChip,
  IconButton,
  Screen,
  StateView,
  Surface,
} from '@/shared/ui';
import { SaveBookmarkSheet } from './save-bookmark-sheet';
import {
  useDeleteSavedItemMutation,
  useLazyListSavedItemsQuery,
  useListSavedItemsQuery,
  useUpdateSavedItemMutation,
} from './saved.api';

export function SavedLibraryScreen() {
  const { t } = useTranslation('saved');
  const router = useRouter();
  const { colors, spacing, radius } = useTheme();
  const language = useAppSelector((state) => state.uiPreferences.language);
  const isOffline = useAppSelector((state) => state.auth.isOffline);

  const [selectedSpaceId, setSelectedSpaceId] = useState<string | undefined>(undefined);
  const [accumulatedItems, setAccumulatedItems] = useState<SavedItemDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<SavedItemDto | null>(null);
  const [selectedCitation, setSelectedCitation] = useState<MessageCitationDto | null>(null);
  const [selectedCitationSpaceId, setSelectedCitationSpaceId] = useState<string | null>(null);

  const { data: spacesData } = useListSpacesQuery({ status: 'active', limit: 50 });
  const {
    data: firstPage,
    isLoading,
    isError,
    refetch,
  } = useListSavedItemsQuery({ spaceId: selectedSpaceId, limit: 20 });
  const [fetchMoreSaved, { isFetching: isLoadingMore }] = useLazyListSavedItemsQuery();
  const [updateSavedItem, { isLoading: isUpdating }] = useUpdateSavedItemMutation();
  const [deleteSavedItem] = useDeleteSavedItemMutation();

  useEffect(() => {
    if (firstPage) {
      setAccumulatedItems(firstPage.items);
      setNextCursor(firstPage.nextCursor);
    }
  }, [firstPage]);

  const handleSpaceFilter = (nextSpaceId: string | undefined) => {
    if (nextSpaceId === selectedSpaceId) {
      return;
    }
    setSelectedSpaceId(nextSpaceId);
    setAccumulatedItems([]);
    setNextCursor(null);
  };

  const handleLoadMore = async () => {
    if (!nextCursor || isLoadingMore) {
      return;
    }
    try {
      const page = await fetchMoreSaved({
        spaceId: selectedSpaceId,
        limit: 20,
        cursor: nextCursor,
      }).unwrap();
      setAccumulatedItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(page.nextCursor);
    } catch {
      // Handled via retry or offline banner.
    }
  };

  const handleUpdateBookmark = async (values: {
    readonly title: string;
    readonly userNote: string | null;
  }) => {
    if (!editingItem || isOffline) {
      return;
    }
    try {
      const res = await updateSavedItem({
        savedItemId: editingItem.id,
        body: values,
      }).unwrap();
      setAccumulatedItems((prev) =>
        prev.map((item) => (item.id === res.savedItem.id ? res.savedItem : item)),
      );
      setEditingItem(null);
    } catch {
      // Keep sheet open for retry.
    }
  };

  const handleDeleteBookmark = async (savedItemId: string) => {
    if (isOffline) {
      return;
    }
    try {
      await deleteSavedItem(savedItemId).unwrap();
      setAccumulatedItems((prev) => prev.filter((item) => item.id !== savedItemId));
    } catch {
      // Handled via offline banner.
    }
  };

  const spaces = spacesData?.items ?? [];
  const stateMode = isLoading
    ? 'loading'
    : isError
      ? 'error'
      : accumulatedItems.length === 0
        ? 'empty'
        : 'content';

  return (
    <Screen
      scrollable
      offlineBanner={isOffline}
      offlineMessage={t('offlineBanner')}
      testID="saved-library-screen"
      header={
        <AppHeader
          title={t('title')}
          subtitle={t('subtitle')}
          onBack={() => router.back()}
          backLabel={t('backA11y')}
        />
      }
    >
      <View style={{ gap: spacing.md, paddingBottom: spacing.xl }}>
        {spaces.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.sm }}
            testID="saved-space-filter-row"
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedSpaceId === undefined }}
              onPress={() => handleSpaceFilter(undefined)}
              style={[
                styles.filterChip,
                {
                  borderRadius: radius.full,
                  paddingHorizontal: spacing.md,
                  backgroundColor:
                    selectedSpaceId === undefined ? colors.accentPrimary : colors.bgSubtle,
                },
              ]}
              testID="saved-filter-all"
            >
              <AppText
                variant="label"
                color={selectedSpaceId === undefined ? 'accentOnPrimary' : 'inkSecondary'}
              >
                {t('filters.allSpaces')}
              </AppText>
            </Pressable>
            {spaces.map((space) => {
              const active = selectedSpaceId === space.id;
              return (
                <Pressable
                  key={space.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => handleSpaceFilter(space.id)}
                  style={[
                    styles.filterChip,
                    {
                      borderRadius: radius.full,
                      paddingHorizontal: spacing.md,
                      backgroundColor: active ? colors.accentPrimary : colors.bgSubtle,
                    },
                  ]}
                  testID={`saved-filter-${space.id}`}
                >
                  <AppText
                    variant="label"
                    color={active ? 'accentOnPrimary' : 'inkSecondary'}
                    numberOfLines={1}
                  >
                    {isolateBidi(space.name)}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {stateMode === 'loading' ? (
          <StateView mode="loading" testID="saved-loading-state" />
        ) : stateMode === 'error' ? (
          <StateView
            mode="error"
            title={t('error.title')}
            description={t('error.description')}
            onAction={() => void refetch()}
            testID="saved-error-state"
          />
        ) : stateMode === 'empty' ? (
          <StateView
            mode="empty"
            title={t('empty.title')}
            description={t('empty.description')}
            testID="saved-empty-state"
          />
        ) : (
          <View style={{ gap: spacing.ms }} testID="saved-items-list">
            {accumulatedItems.map((item) => (
              <Surface
                key={item.id}
                variant="card"
                padding="md"
                radiusToken="lg"
                testID={`saved-card-${item.id}`}
              >
                <View style={{ gap: spacing.sm }}>
                  <View style={[styles.cardHeader, { gap: spacing.sm }]}>
                    <View style={styles.cardHeaderBody}>
                      <AppText variant="sectionTitle" numberOfLines={2}>
                        {isolateBidi(item.title)}
                      </AppText>
                      <AppText variant="caption" color="inkSecondary">
                        {[
                          item.spaceName ? isolateBidi(item.spaceName) : null,
                          t(`badges.${item.sourceType}`),
                          formatDate(item.createdAt, 'short', language),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </AppText>
                    </View>
                    <View style={[styles.headerActions, { gap: spacing.xs }]}>
                      <IconButton
                        icon={Pencil}
                        variant="subtle"
                        accessibilityLabel={t('actions.edit')}
                        onPress={() => setEditingItem(item)}
                        disabled={isOffline}
                        testID={`saved-edit-${item.id}`}
                      />
                      <IconButton
                        icon={Trash2}
                        variant="subtle"
                        accessibilityLabel={t('actions.delete')}
                        onPress={() => void handleDeleteBookmark(item.id)}
                        disabled={isOffline}
                        testID={`saved-delete-${item.id}`}
                      />
                    </View>
                  </View>

                  {!item.sourceAvailable ? (
                    <View
                      style={[
                        styles.removedBadge,
                        {
                          backgroundColor: colors.statusNeutralSoft,
                          borderRadius: radius.sm,
                          paddingHorizontal: spacing.sm,
                          paddingVertical: spacing.xs,
                        },
                      ]}
                      testID={`saved-source-removed-${item.id}`}
                    >
                      <AppText variant="caption" color="statusNeutral">
                        {t('badges.sourceRemoved')}
                      </AppText>
                    </View>
                  ) : null}

                  <Surface variant="subtle" padding="sm" radiusToken="md">
                    <AppText variant="body" color="inkPrimary" numberOfLines={6}>
                      {item.excerptMarkdown}
                    </AppText>
                  </Surface>

                  {item.userNote ? (
                    <View style={{ gap: spacing.xxs }}>
                      <AppText variant="caption" color="accentPrimary">
                        {t('noteLabel')}
                      </AppText>
                      <AppText variant="subhead" color="inkSecondary">
                        {item.userNote}
                      </AppText>
                    </View>
                  ) : null}

                  {item.citations.length > 0 ? (
                    <View style={[styles.citationsWrap, { gap: spacing.xs }]}>
                      {item.citations.map((cit) => (
                        <CitationChip
                          key={cit.id}
                          indexLabel={`[${formatNumber(cit.rank)}]`}
                          documentTitle={cit.documentTitle}
                          pageNumber={cit.pageNumber}
                          pageEnd={cit.pageEnd}
                          onPress={() => {
                            setSelectedCitationSpaceId(item.knowledgeSpaceId);
                            setSelectedCitation(cit);
                          }}
                          testID={`saved-citation-${item.id}-${cit.rank}`}
                        />
                      ))}
                    </View>
                  ) : null}

                  {item.sourceAvailable &&
                  item.sourceType === 'chunk' &&
                  item.knowledgeSpaceId &&
                  item.sourceDocumentId ? (
                    <View style={[styles.footerRow, { gap: spacing.sm }]}>
                      <AppText variant="caption" color="inkSecondary" style={styles.footerMeta}>
                        {[
                          item.sourceDocumentTitle ? isolateBidi(item.sourceDocumentTitle) : null,
                          item.sourcePageNumber !== null
                            ? item.sourcePageEnd !== null &&
                              item.sourcePageEnd > item.sourcePageNumber
                              ? `p. ${formatNumber(item.sourcePageNumber)}–${formatNumber(item.sourcePageEnd)}`
                              : `p. ${formatNumber(item.sourcePageNumber)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </AppText>
                      <Button
                        variant="ghost"
                        trailingIcon={ArrowUpRight}
                        label={t('actions.openSource')}
                        onPress={() =>
                          router.push(
                            `/(app)/spaces/${item.knowledgeSpaceId}/documents/${item.sourceDocumentId}`,
                          )
                        }
                        testID={`saved-open-doc-${item.id}`}
                      />
                    </View>
                  ) : null}

                  {item.sourceAvailable &&
                  item.sourceType === 'message' &&
                  item.knowledgeSpaceId &&
                  item.sourceConversationId ? (
                    <View style={styles.footerRow}>
                      <Button
                        variant="ghost"
                        trailingIcon={ArrowUpRight}
                        label={t('actions.openThread')}
                        onPress={() =>
                          router.push({
                            pathname: '/(app)/spaces/[spaceId]/chat',
                            params: {
                              spaceId: item.knowledgeSpaceId!,
                              conversationId: item.sourceConversationId!,
                            },
                          })
                        }
                        testID={`saved-open-thread-${item.id}`}
                      />
                    </View>
                  ) : null}
                </View>
              </Surface>
            ))}

            {nextCursor ? (
              <Button
                variant="secondary"
                fullWidth
                label={t('actions.loadMore')}
                loading={isLoadingMore}
                onPress={() => void handleLoadMore()}
                testID="saved-load-more-button"
              />
            ) : null}
          </View>
        )}
      </View>

      <SaveBookmarkSheet
        isPresented={editingItem !== null}
        mode="edit"
        initialTitle={editingItem?.title ?? ''}
        initialNote={editingItem?.userNote ?? ''}
        isSubmitting={isUpdating}
        onDismiss={() => setEditingItem(null)}
        onSubmit={(values) => void handleUpdateBookmark(values)}
      />

      <CitationInspectorSheet
        citation={selectedCitation}
        onDismiss={() => setSelectedCitation(null)}
        onOpenNote={(documentId) => {
          if (selectedCitationSpaceId) {
            router.push(`/(app)/spaces/${selectedCitationSpaceId}/documents/${documentId}`);
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  filterChip: {
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  cardHeaderBody: {
    flex: 1,
    gap: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  removedBadge: {
    alignSelf: 'flex-start',
  },
  citationsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerMeta: {
    flex: 1,
  },
});
