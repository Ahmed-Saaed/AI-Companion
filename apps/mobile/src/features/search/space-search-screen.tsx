/**
 * WHY EXPLICIT SUBMIT SEARCH + REDIS-BACKED FILTER TOGGLES:
 * 1. Hybrid semantic search invokes an embedding model on uncached queries, so search runs
 *    only on explicit submit (never on every keystroke).
 * 2. Toggling format or document filters after a submitted search re-runs the query against
 *    the backend's 5-minute hashed Redis vector cache with zero extra embedding cost.
 * 3. Highlights are rendered via native <Text> slices from validated UTF-16 ranges, never
 *    HTML or WebView, keeping untrusted book passages safe across English LTR and Arabic RTL.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, BookOpen, Clock, FileText, Search, X } from 'lucide-react-native';
import {
  SEARCH_CONFIG,
  type DocumentDto,
  type SearchFormatFilter,
  type SearchHitDto,
  type SearchMode,
} from '@ai-companion/shared';
import { useGetMeQuery } from '@/features/account/account.api';
import { readChatDraft, writeChatDraft } from '@/features/chat/chat-draft';
import {
  readApiError,
  useLazyListDocumentsQuery,
  useListDocumentsQuery,
} from '@/features/documents/documents.api';
import { useCreateSavedItemMutation } from '@/features/saved/saved.api';
import { useGetSpaceQuery } from '@/features/spaces/spaces.api';
import { formatNumber, isolateBidi } from '@/core/i18n';
import { useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import {
  AppHeader,
  AppText,
  Button,
  Icon,
  IconButton,
  Screen,
  StateView,
  Surface,
  TextField,
} from '@/shared/ui';
import { PassageInspectorSheet } from './passage-inspector-sheet';
import {
  clearRecentSearchesForSpace,
  readRecentSearches,
  removeRecentSearch,
  saveRecentSearch,
  type RecentSearchEntry,
} from './recent-searches.store';
import { useSearchSpaceMutation } from './search.api';
import {
  appendPassagePromptToDraft,
  buildAskInChatPrompt,
  sliceHighlightedExcerpt,
} from './search-helpers';

export function SpaceSearchScreen() {
  const { t } = useTranslation('search');
  const { t: tChat } = useTranslation('chat');
  const router = useRouter();
  const { colors, spacing, radius, typography } = useTheme();
  const { spaceId } = useLocalSearchParams<{ spaceId: string }>();

  const language = useAppSelector((state) => state.uiPreferences.language);
  const isOffline = useAppSelector((state) => state.auth.isOffline);

  const { data: meData } = useGetMeQuery();
  const userId = meData?.user.id;
  const { data: spaceData } = useGetSpaceQuery(spaceId);
  const isArchived = spaceData?.space.archivedAt != null;

  const [queryText, setQueryText] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState<string | null>(null);
  const [mode, setMode] = useState<SearchMode>('hybrid');
  const [formatFilter, setFormatFilter] = useState<'all' | SearchFormatFilter>('all');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [docPickerOpen, setDocPickerOpen] = useState(false);

  const [recentSearches, setRecentSearches] = useState<RecentSearchEntry[]>([]);
  const [selectedHit, setSelectedHit] = useState<SearchHitDto | null>(null);
  const [bookmarkState, setBookmarkState] = useState<'idle' | 'saved' | 'already_saved'>('idle');

  const [
    runSearch,
    { data: searchData, isLoading: isSearching, isError, error, reset: resetSearch },
  ] = useSearchSpaceMutation();
  const [createSavedItem, { isLoading: isSavingBookmark }] = useCreateSavedItemMutation();

  // Indexed documents list for the optional document filter picker (paginated via nextCursor).
  const { data: indexedDocsPage } = useListDocumentsQuery(
    { spaceId, status: 'indexed', limit: 50 },
    { skip: !spaceId || !docPickerOpen },
  );
  const [fetchMoreIndexedDocs, { isFetching: isLoadingMoreDocs }] = useLazyListDocumentsQuery();
  const [extraIndexedDocs, setExtraIndexedDocs] = useState<DocumentDto[]>([]);
  const [docsNextCursor, setDocsNextCursor] = useState<string | null | undefined>(undefined);

  const indexedDocs = useMemo(() => {
    const base = indexedDocsPage?.items ?? [];
    if (extraIndexedDocs.length === 0) {
      return base;
    }
    const seen = new Set(base.map((d) => d.id));
    return [...base, ...extraIndexedDocs.filter((d) => !seen.has(d.id))];
  }, [indexedDocsPage?.items, extraIndexedDocs]);

  const effectiveDocsNextCursor =
    docsNextCursor === undefined ? (indexedDocsPage?.nextCursor ?? null) : docsNextCursor;

  useEffect(() => {
    setRecentSearches(readRecentSearches(userId, spaceId));
  }, [userId, spaceId]);

  useEffect(() => {
    setBookmarkState('idle');
  }, [selectedHit?.chunkId]);

  const executeSearch = async (params?: {
    readonly overrideQuery?: string;
    readonly overrideMode?: SearchMode;
    readonly overrideFormat?: 'all' | SearchFormatFilter;
    readonly overrideDocIds?: readonly string[];
  }) => {
    const rawQ = (params?.overrideQuery ?? queryText).trim();
    if (!spaceId || isOffline || rawQ.length < SEARCH_CONFIG.minQueryLength) {
      return;
    }

    const activeMode = params?.overrideMode ?? mode;
    const activeFormat = params?.overrideFormat ?? formatFilter;
    const activeDocIds = params?.overrideDocIds ?? selectedDocIds;

    const filters: { formats?: SearchFormatFilter[]; documentIds?: string[] } = {};
    if (activeFormat !== 'all') {
      filters.formats = [activeFormat];
    }
    if (activeDocIds.length > 0) {
      filters.documentIds = activeDocIds.slice(0, SEARCH_CONFIG.maxDocumentIdsFilter);
    }

    setSubmittedQuery(rawQ);
    setRecentSearches(saveRecentSearch(userId, spaceId, rawQ, activeMode));

    try {
      await runSearch({
        spaceId,
        body: {
          query: rawQ,
          mode: activeMode,
          limit: SEARCH_CONFIG.defaultLimit,
          ...(Object.keys(filters).length > 0 ? { filters } : {}),
        },
      }).unwrap();
    } catch {
      // Handled via isError + error state below.
    }
  };

  const handleModeChange = (nextMode: SearchMode) => {
    setMode(nextMode);
    if (submittedQuery && !isOffline) {
      void executeSearch({ overrideQuery: submittedQuery, overrideMode: nextMode });
    }
  };

  const handleFormatChange = (nextFormat: 'all' | SearchFormatFilter) => {
    setFormatFilter(nextFormat);
    if (submittedQuery && !isOffline) {
      void executeSearch({ overrideQuery: submittedQuery, overrideFormat: nextFormat });
    }
  };

  const toggleDocFilter = (docId: string) => {
    const nextIds = selectedDocIds.includes(docId)
      ? selectedDocIds.filter((id) => id !== docId)
      : selectedDocIds.length < SEARCH_CONFIG.maxDocumentIdsFilter
        ? [...selectedDocIds, docId]
        : selectedDocIds;
    setSelectedDocIds(nextIds);
    if (submittedQuery && !isOffline) {
      void executeSearch({ overrideQuery: submittedQuery, overrideDocIds: nextIds });
    }
  };

  const handleLoadMoreIndexedDocs = async () => {
    if (!spaceId || !effectiveDocsNextCursor || isLoadingMoreDocs) {
      return;
    }
    const page = await fetchMoreIndexedDocs({
      spaceId,
      status: 'indexed',
      limit: 50,
      cursor: effectiveDocsNextCursor,
    }).unwrap();
    setExtraIndexedDocs((prev) => [...prev, ...page.items]);
    setDocsNextCursor(page.nextCursor);
  };

  const handleSaveBookmark = async (hit: SearchHitDto) => {
    if (isOffline) {
      return;
    }
    try {
      const res = await createSavedItem({
        sourceChunkId: hit.chunkId,
        title: hit.documentTitle,
      }).unwrap();
      setBookmarkState(res.alreadySaved ? 'already_saved' : 'saved');
    } catch {
      // Keep idle so user can retry.
    }
  };

  const handleJumpToSource = (hit: SearchHitDto) => {
    router.push({
      pathname: '/(app)/spaces/[spaceId]/documents/[documentId]',
      params: {
        spaceId,
        documentId: hit.documentId,
        aroundOrdinal: String(hit.ordinal),
        highlightChunkId: hit.chunkId,
      },
    });
  };

  const handleAskInChat = (hit: SearchHitDto) => {
    if (isArchived) {
      return;
    }
    const existingNewDraft = readChatDraft(userId, spaceId, null);
    const prompt = buildAskInChatPrompt(hit, language);
    const mergedDraft = appendPassagePromptToDraft(existingNewDraft, prompt);
    writeChatDraft(userId, spaceId, mergedDraft, null);
    router.push({
      pathname: '/(app)/spaces/[spaceId]/chat',
      params: { spaceId, newChat: '1' },
    });
  };

  const apiError = isError ? readApiError(error) : null;
  const isByokRequired = apiError?.code === 'BYOK_KEY_REQUIRED';
  const canSubmit = !isOffline && queryText.trim().length >= SEARCH_CONFIG.minQueryLength;

  return (
    <Screen
      scrollable
      offlineBanner={isOffline}
      offlineMessage={t('banners.offline')}
      testID="space-search-screen"
      header={
        <AppHeader
          title={spaceData ? isolateBidi(spaceData.space.name) : t('title')}
          onBack={() => router.back()}
          backLabel={tChat('header.backA11y')}
        />
      }
    >
      <View style={{ gap: spacing.md, paddingBottom: spacing.xl }}>
        {/* Space-level Notes | Search | Chat switcher */}
        <View
          style={[
            styles.tabSwitcher,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderHairline,
              borderRadius: radius.md,
              padding: spacing.xxs,
              gap: spacing.xs,
            },
          ]}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: false }}
            onPress={() =>
              router.replace({
                pathname: '/(app)/spaces/[spaceId]',
                params: { spaceId },
              })
            }
            style={[styles.tabItem, { borderRadius: radius.sm }]}
            testID="space-tab-notes"
          >
            <AppText variant="label" color="inkSecondary">
              {tChat('tabs.notes')}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: true }}
            style={[
              styles.tabItem,
              { backgroundColor: colors.accentPrimary, borderRadius: radius.sm },
            ]}
            testID="space-tab-search"
          >
            <AppText variant="label" color="accentOnPrimary">
              {tChat('tabs.search')}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: false }}
            onPress={() =>
              router.replace({
                pathname: '/(app)/spaces/[spaceId]/chat',
                params: { spaceId },
              })
            }
            style={[styles.tabItem, { borderRadius: radius.sm }]}
            testID="space-tab-chat"
          >
            <AppText variant="label" color="inkSecondary">
              {tChat('tabs.chat')}
            </AppText>
          </Pressable>
        </View>

        {/* Search input and explicit Submit button */}
        <View style={{ gap: spacing.sm }}>
          <View style={[styles.searchRow, { gap: spacing.xs }]}>
            <View style={{ flex: 1 }}>
              <TextField
                label={t('title')}
                value={queryText}
                onChangeText={setQueryText}
                placeholder={t('placeholder')}
                returnKeyType="search"
                onSubmitEditing={() => void executeSearch()}
                maxLength={SEARCH_CONFIG.maxQueryLength}
                testID="space-search-input"
              />
            </View>
            {queryText.length > 0 ? (
              <IconButton
                icon={X}
                accessibilityLabel={t('clearQuery')}
                onPress={() => {
                  setQueryText('');
                  setSubmittedQuery(null);
                  resetSearch();
                }}
                testID="space-search-clear-button"
              />
            ) : null}
          </View>

          <Button
            variant="primary"
            fullWidth
            leadingIcon={Search}
            label={t('submit')}
            disabled={!canSubmit || isSearching}
            loading={isSearching}
            onPress={() => void executeSearch()}
            testID="space-search-submit-button"
          />
        </View>

        {/* Hybrid vs Exact mode toggle */}
        <View
          style={[
            styles.modeRow,
            {
              backgroundColor: colors.bgSubtle,
              borderRadius: radius.md,
              padding: spacing.xxs,
              gap: spacing.xs,
            },
          ]}
        >
          {(['hybrid', 'exact'] as const).map((option) => {
            const active = mode === option;
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                onPress={() => handleModeChange(option)}
                style={[
                  styles.modeChip,
                  {
                    backgroundColor: active ? colors.bgSurface : 'transparent',
                    borderColor: active ? colors.borderStrong : 'transparent',
                    borderWidth: active ? StyleSheet.hairlineWidth : 0,
                    borderRadius: radius.sm,
                  },
                ]}
                testID={`search-mode-${option}`}
              >
                <AppText variant="label" color={active ? 'inkPrimary' : 'inkSecondary'}>
                  {t(`modes.${option}`)}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        {/* Format and Document filter chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: spacing.xs }}
        >
          {(['all', 'book', 'note'] as const).map((fmt) => {
            const active = formatFilter === fmt;
            const labelKey = fmt === 'all' ? 'all' : fmt === 'book' ? 'books' : 'notes';
            return (
              <Pressable
                key={fmt}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => handleFormatChange(fmt)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? colors.accentSoft : colors.bgSurface,
                    borderColor: active ? colors.accentPrimary : colors.borderHairline,
                    borderRadius: radius.full,
                    paddingHorizontal: spacing.ms,
                  },
                ]}
                testID={`search-filter-format-${fmt}`}
              >
                <AppText variant="label" color={active ? 'accentPrimary' : 'inkSecondary'}>
                  {t(`filters.${labelKey}`)}
                </AppText>
              </Pressable>
            );
          })}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: docPickerOpen, selected: selectedDocIds.length > 0 }}
            onPress={() => setDocPickerOpen((open) => !open)}
            style={[
              styles.filterChip,
              {
                backgroundColor:
                  selectedDocIds.length > 0 || docPickerOpen ? colors.accentSoft : colors.bgSurface,
                borderColor:
                  selectedDocIds.length > 0 || docPickerOpen
                    ? colors.accentPrimary
                    : colors.borderHairline,
                borderRadius: radius.full,
                paddingHorizontal: spacing.ms,
              },
            ]}
            testID="search-filter-documents-toggle"
          >
            <AppText
              variant="label"
              color={selectedDocIds.length > 0 || docPickerOpen ? 'accentPrimary' : 'inkSecondary'}
            >
              {selectedDocIds.length > 0
                ? t('filters.documentsSelected', { count: formatNumber(selectedDocIds.length) })
                : t('filters.documents')}
            </AppText>
          </Pressable>
        </ScrollView>

        {/* Expandable paginated indexed document picker */}
        {docPickerOpen ? (
          <Surface variant="card" padding="md" radiusToken="md" testID="search-document-picker">
            <View style={{ gap: spacing.sm }}>
              {selectedDocIds.length > 0 ? (
                <View style={{ alignItems: 'flex-start' }}>
                  <Button
                    variant="ghost"
                    size="sm"
                    label={t('filters.clearDocuments')}
                    onPress={() => {
                      setSelectedDocIds([]);
                      if (submittedQuery && !isOffline) {
                        void executeSearch({ overrideQuery: submittedQuery, overrideDocIds: [] });
                      }
                    }}
                    testID="search-clear-doc-filters"
                  />
                </View>
              ) : null}

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                {indexedDocs.map((doc) => {
                  const selected = selectedDocIds.includes(doc.id);
                  return (
                    <Pressable
                      key={doc.id}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected }}
                      onPress={() => toggleDocFilter(doc.id)}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: selected ? colors.accentSoft : colors.bgSubtle,
                          borderColor: selected ? colors.accentPrimary : colors.borderHairline,
                          borderRadius: radius.md,
                          paddingHorizontal: spacing.sm,
                        },
                      ]}
                      testID={`search-doc-chip-${doc.id}`}
                    >
                      <AppText
                        variant="caption"
                        color={selected ? 'accentPrimary' : 'inkPrimary'}
                        numberOfLines={1}
                      >
                        {isolateBidi(doc.title ?? doc.originalFilename)}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              {effectiveDocsNextCursor ? (
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('filters.loadMoreDocuments')}
                  loading={isLoadingMoreDocs}
                  onPress={() => void handleLoadMoreIndexedDocs()}
                  testID="search-load-more-docs"
                />
              ) : null}
            </View>
          </Surface>
        ) : null}

        {/* Degraded exact fallback banner */}
        {searchData?.degradedToExact ? (
          <Surface
            variant="subtle"
            padding="sm"
            radiusToken="md"
            style={{ backgroundColor: colors.statusWarningSoft }}
            testID="search-degraded-banner"
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Icon icon={AlertTriangle} size="sm" color="statusWarning" />
              <AppText variant="caption" color="statusWarning" style={{ flex: 1 }}>
                {t('banners.degradedToExact')}
              </AppText>
            </View>
          </Surface>
        ) : null}

        {/* Processing sources banner */}
        {searchData &&
        searchData.indexedDocumentCount > 0 &&
        searchData.processingDocumentCount > 0 ? (
          <AppText variant="caption" color="inkSecondary" testID="search-processing-banner">
            {t('banners.processingNotice', { count: searchData.processingDocumentCount })}
          </AppText>
        ) : null}

        {/* Main results / states */}
        {isSearching ? (
          <StateView mode="loading" testID="search-loading-state" />
        ) : isByokRequired ? (
          <StateView
            mode="error"
            title={t('states.byokRequiredTitle')}
            description={t('states.byokRequiredDescription')}
            actionLabel={t('states.switchToExact')}
            onAction={() => handleModeChange('exact')}
            testID="search-byok-required-state"
          />
        ) : isError ? (
          <StateView
            mode="error"
            title={t('states.errorTitle')}
            description={t('states.errorDescription')}
            actionLabel={t('states.retry')}
            onAction={() => void executeSearch()}
            testID="search-error-state"
          />
        ) : searchData ? (
          searchData.indexedDocumentCount === 0 ? (
            searchData.processingDocumentCount > 0 ? (
              <StateView
                mode="empty"
                title={t('states.indexingTitle')}
                description={t('states.indexingDescription')}
                testID="search-indexing-state"
              />
            ) : (
              <StateView
                mode="empty"
                title={t('states.emptySpaceTitle')}
                description={t('states.emptySpaceDescription')}
                testID="search-empty-space-state"
              />
            )
          ) : searchData.results.length === 0 ? (
            <StateView
              mode="empty"
              title={t('states.zeroResultsTitle')}
              description={t('states.zeroResultsDescription')}
              testID="search-zero-results-state"
            />
          ) : (
            <View style={{ gap: spacing.ms }} testID="search-results-list">
              <AppText variant="caption" color="inkSecondary">
                {t('states.resultsCount', { count: searchData.totalReturned })}
              </AppText>

              {searchData.results.map((hit) => {
                const isBook = hit.documentFormat === 'pdf' || hit.documentFormat === 'epub';
                const segments = sliceHighlightedExcerpt(hit.excerpt, hit.highlights);
                const metaParts: string[] = [];
                if (hit.chapterTitle) {
                  metaParts.push(isolateBidi(hit.chapterTitle));
                } else if (hit.sectionPath) {
                  metaParts.push(isolateBidi(hit.sectionPath));
                }
                if (hit.pageNumber !== null) {
                  metaParts.push(
                    hit.pageEnd !== null && hit.pageEnd > hit.pageNumber
                      ? t('inspector.pageRange', {
                          start: formatNumber(hit.pageNumber),
                          end: formatNumber(hit.pageEnd),
                        })
                      : t('inspector.page', { page: formatNumber(hit.pageNumber) }),
                  );
                }

                return (
                  <Pressable
                    key={hit.chunkId}
                    accessibilityRole="button"
                    accessibilityLabel={hit.documentTitle}
                    onPress={() => setSelectedHit(hit)}
                    testID={`search-hit-${hit.chunkId}`}
                  >
                    <Surface variant="card" padding="md" radiusToken="md">
                      <View style={{ gap: spacing.xs }}>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: spacing.sm,
                          }}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: spacing.xs,
                              flex: 1,
                            }}
                          >
                            <Icon
                              icon={isBook ? BookOpen : FileText}
                              size="sm"
                              color="accentPrimary"
                            />
                            <AppText
                              variant="label"
                              color="inkPrimary"
                              numberOfLines={1}
                              style={{ flex: 1 }}
                            >
                              {isolateBidi(hit.documentTitle)}
                            </AppText>
                          </View>

                          <View
                            style={{
                              backgroundColor: colors.accentSoft,
                              borderRadius: radius.full,
                              paddingHorizontal: spacing.sm,
                              paddingVertical: spacing.xxs,
                            }}
                          >
                            <AppText variant="caption" color="accentPrimary">
                              {t(`matchTypes.${hit.matchType}`)}
                            </AppText>
                          </View>
                        </View>

                        {metaParts.length > 0 ? (
                          <AppText variant="caption" color="inkSecondary" numberOfLines={1}>
                            {metaParts.join(' · ')}
                          </AppText>
                        ) : null}

                        <Text
                          style={[typography.body, { color: colors.inkPrimary }]}
                          maxFontSizeMultiplier={1.6}
                        >
                          {segments.map((seg, idx) =>
                            seg.highlighted ? (
                              <Text
                                key={idx}
                                style={{
                                  backgroundColor: colors.accentSoft,
                                  color: colors.accentPrimary,
                                }}
                              >
                                {seg.text}
                              </Text>
                            ) : (
                              <Text key={idx}>{seg.text}</Text>
                            ),
                          )}
                        </Text>
                      </View>
                    </Surface>
                  </Pressable>
                );
              })}
            </View>
          )
        ) : (
          <View style={{ gap: spacing.md }}>
            {recentSearches.length > 0 ? (
              <View style={{ gap: spacing.sm }} testID="recent-searches-section">
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <AppText variant="sectionTitle">{t('recent.title')}</AppText>
                  <Button
                    variant="ghost"
                    size="sm"
                    label={t('recent.clearAll')}
                    onPress={() => {
                      clearRecentSearchesForSpace(userId, spaceId);
                      setRecentSearches([]);
                    }}
                    testID="recent-searches-clear-all"
                  />
                </View>

                {recentSearches.map((entry) => (
                  <Surface
                    key={`${entry.mode}:${entry.query}`}
                    variant="card"
                    padding="sm"
                    radiusToken="md"
                  >
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: spacing.sm,
                      }}
                    >
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          setQueryText(entry.query);
                          setMode(entry.mode);
                          void executeSearch({
                            overrideQuery: entry.query,
                            overrideMode: entry.mode,
                          });
                        }}
                        style={{
                          flex: 1,
                          minHeight: 48,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: spacing.sm,
                        }}
                        testID={`recent-search-${entry.query}`}
                      >
                        <Icon icon={Clock} size="sm" color="inkMuted" />
                        <View style={{ flex: 1 }}>
                          <AppText variant="bodyMedium" numberOfLines={1}>
                            {entry.query}
                          </AppText>
                          <AppText variant="caption" color="inkSecondary">
                            {t(`modes.${entry.mode}`)}
                          </AppText>
                        </View>
                      </Pressable>

                      <IconButton
                        icon={X}
                        accessibilityLabel={t('recent.removeA11y', { query: entry.query })}
                        onPress={() =>
                          setRecentSearches(
                            removeRecentSearch(userId, spaceId, entry.query, entry.mode),
                          )
                        }
                      />
                    </View>
                  </Surface>
                ))}
              </View>
            ) : (
              <StateView
                mode="empty"
                title={t('states.idleTitle')}
                description={t('states.idleDescription')}
                testID="search-idle-state"
              />
            )}
          </View>
        )}
      </View>

      <PassageInspectorSheet
        hit={selectedHit}
        isArchived={isArchived}
        isOffline={isOffline}
        isSavingBookmark={isSavingBookmark}
        bookmarkState={bookmarkState}
        onDismiss={() => setSelectedHit(null)}
        onJumpToSource={handleJumpToSource}
        onSaveBookmark={(hit) => void handleSaveBookmark(hit)}
        onAskInChat={handleAskInChat}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  tabSwitcher: {
    flexDirection: 'row',
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabItem: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  modeRow: {
    flexDirection: 'row',
  },
  modeChip: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChip: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
