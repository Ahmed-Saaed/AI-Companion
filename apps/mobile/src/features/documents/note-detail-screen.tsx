/**
 * WHY NOTE DETAIL DERIVES ITS STEPPER FROM SERVER TIMESTAMPS:
 * The stepper is computed from `status`, `createdAt`, `latestJob.startedAt`, and
 * `indexedAt`/`latestJob.completedAt`, never from local timers, so reopening the screen after
 * backgrounding always shows the true pipeline state. Raw note text is rendered as plain
 * `<Text>` only (never Markdown or HTML) because uploaded content is untrusted.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Bookmark, RotateCcw, Trash2 } from 'lucide-react-native';
import type { DocumentChunkPreviewDto, DocumentDetailDto } from '@ai-companion/shared';
import { formatNumber, isolateBidi } from '@/core/i18n';
import { setActiveBookRoute } from '@/core/notifications/book-notifications';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { useGetSpaceQuery } from '@/features/spaces/spaces.api';
import { SaveBookmarkSheet } from '@/features/saved/save-bookmark-sheet';
import { useCreateSavedItemMutation } from '@/features/saved/saved.api';
import {
  AppHeader,
  AppText,
  Button,
  Divider,
  Screen,
  StateView,
  StatusBadge,
  Surface,
} from '@/shared/ui';
import {
  documentChunksTag,
  documentsApi,
  readApiError,
  useDeleteDocumentMutation,
  useGetDocumentQuery,
  useLazyListDocumentChunksQuery,
  useListDocumentChunksQuery,
  useRetryDocumentMutation,
} from './documents.api';
import {
  ACTIVE_POLL_INTERVAL_MS,
  formatBytes,
  formatDateTime,
  useIsAppForeground,
} from './documents-helpers';

const ACTIVE_STATES = ['uploaded', 'queued', 'extracting', 'chunking', 'embedding'] as const;

function Stepper({ doc, language }: { doc: DocumentDetailDto; language: 'en' | 'ar' }) {
  const { t } = useTranslation('documents');
  const { colors, spacing, radius } = useTheme();
  const failed = doc.status === 'failed';
  const processing = (ACTIVE_STATES as readonly string[]).includes(doc.status);
  const steps = [
    { key: 'added', done: true, at: doc.createdAt },
    {
      key: failed ? 'failed' : 'processing',
      done: failed || doc.status === 'indexed',
      active: processing,
      at: doc.latestJob?.startedAt ?? null,
    },
    {
      key: 'indexed',
      done: doc.status === 'indexed',
      at: doc.indexedAt ?? doc.latestJob?.completedAt ?? null,
    },
  ] as const;

  return (
    <View style={{ gap: spacing.sm }} testID="note-stepper">
      {steps.map((step) => (
        <View key={step.key} style={[styles.stepRow, { gap: spacing.sm }]}>
          <View
            style={[
              styles.dot,
              {
                borderRadius: radius.full,
                backgroundColor: step.done
                  ? step.key === 'failed'
                    ? colors.statusDanger
                    : colors.accentPrimary
                  : 'active' in step && step.active
                    ? colors.statusWarning
                    : colors.borderHairline,
              },
            ]}
          />
          <View style={styles.stepBody}>
            <AppText variant="label">{t(`detail.stepper.${step.key}`)}</AppText>
            {step.at ? (
              <AppText variant="caption" color="inkSecondary">
                {formatDateTime(step.at, language)}
              </AppText>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

export function NoteDetailScreen() {
  const { t } = useTranslation('documents');
  const { t: tSaved } = useTranslation('saved');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { spacing, colors, radius } = useTheme();
  const {
    spaceId,
    documentId,
    aroundOrdinal: rawAroundOrdinal,
    highlightChunkId,
  } = useLocalSearchParams<{
    spaceId: string;
    documentId: string;
    aroundOrdinal?: string;
    highlightChunkId?: string;
  }>();
  const parsedAroundOrdinal =
    rawAroundOrdinal !== undefined && /^\d+$/.test(rawAroundOrdinal)
      ? Number.parseInt(rawAroundOrdinal, 10)
      : undefined;

  // Suppress duplicate foreground push notifications while the user is already viewing this book.
  useEffect(() => {
    if (!spaceId || !documentId) {
      return;
    }
    setActiveBookRoute({ spaceId, documentId });
    return () => {
      setActiveBookRoute(null);
    };
  }, [spaceId, documentId]);
  const language = useAppSelector((state) => state.uiPreferences.language);
  const isOffline = useAppSelector((state) => state.auth.isOffline);
  const foreground = useIsAppForeground();

  const { data: spaceData } = useGetSpaceQuery(spaceId);
  const [polling, setPolling] = useState(0);
  const { data, isLoading, isError, error, refetch } = useGetDocumentQuery(
    { spaceId, documentId },
    { pollingInterval: polling, skip: !spaceId || !documentId },
  );
  const doc = data?.document;
  const isActive = doc ? (ACTIVE_STATES as readonly string[]).includes(doc.status) : false;

  useEffect(() => {
    setPolling(isActive && foreground ? ACTIVE_POLL_INTERVAL_MS : 0);
  }, [isActive, foreground]);

  // Refresh chunk previews exactly when the note transitions to indexed.
  const previousStatusRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      doc &&
      previousStatusRef.current &&
      previousStatusRef.current !== 'indexed' &&
      doc.status === 'indexed'
    ) {
      dispatch(documentsApi.util.invalidateTags([documentChunksTag(doc.id)]));
    }
    previousStatusRef.current = doc?.status;
  }, [dispatch, doc]);

  const [retryDocument, { isLoading: isRetrying }] = useRetryDocumentMutation();
  const [deleteDocument, { isLoading: isDeleting }] = useDeleteDocumentMutation();
  const [retryFailed, setRetryFailed] = useState(false);

  const [chunksOpen, setChunksOpen] = useState(parsedAroundOrdinal !== undefined);
  const [bookmarkChunk, setBookmarkChunk] = useState<DocumentChunkPreviewDto | null>(null);
  const [createSavedItem, { isLoading: isSavingBookmark }] = useCreateSavedItemMutation();
  const { data: firstChunks } = useListDocumentChunksQuery(
    {
      spaceId,
      documentId,
      limit: 20,
      ...(parsedAroundOrdinal !== undefined ? { aroundOrdinal: parsedAroundOrdinal } : {}),
    },
    { skip: !chunksOpen || !doc || doc.chunkCount === 0 },
  );
  const [loadChunkPage, { isFetching: isLoadingChunkPage }] = useLazyListDocumentChunksQuery();
  const [earlierChunks, setEarlierChunks] = useState<DocumentChunkPreviewDto[]>([]);
  const [prevCursor, setPrevCursor] = useState<number | null | undefined>(undefined);
  const [moreChunks, setMoreChunks] = useState<DocumentChunkPreviewDto[]>([]);
  const [moreCursor, setMoreCursor] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    if (parsedAroundOrdinal !== undefined) {
      setChunksOpen(true);
      setEarlierChunks([]);
      setPrevCursor(undefined);
      setMoreChunks([]);
      setMoreCursor(undefined);
    }
  }, [parsedAroundOrdinal, highlightChunkId]);

  const chunkItems = [...earlierChunks, ...(firstChunks?.items ?? []), ...moreChunks];
  const prevBefore =
    prevCursor === undefined ? (firstChunks?.prevBeforeOrdinal ?? null) : prevCursor;
  const nextAfter = moreCursor === undefined ? (firstChunks?.nextAfterOrdinal ?? null) : moreCursor;
  const jumpedChunkMissing =
    Boolean(highlightChunkId) &&
    firstChunks !== undefined &&
    !chunkItems.some((c) => c.id === highlightChunkId);

  const loadPreviousChunks = async () => {
    if (prevBefore === null || isLoadingChunkPage) {
      return;
    }
    const page = await loadChunkPage({
      spaceId,
      documentId,
      beforeOrdinal: prevBefore,
      limit: 20,
    }).unwrap();
    setEarlierChunks((prev) => [...page.items, ...prev]);
    setPrevCursor(page.prevBeforeOrdinal);
  };

  const loadMoreChunks = async () => {
    if (nextAfter === null || isLoadingChunkPage) {
      return;
    }
    const page = await loadChunkPage({
      spaceId,
      documentId,
      afterOrdinal: nextAfter,
      limit: 20,
    }).unwrap();
    setMoreChunks((prev) => [...prev, ...page.items]);
    setMoreCursor(page.nextAfterOrdinal);
  };

  const confirmRemove = () => {
    Alert.alert(t('detail.removeTitle'), t('detail.removeBody'), [
      { text: t('detail.removeCancel'), style: 'cancel' },
      {
        text: t('detail.removeConfirm'),
        style: 'destructive',
        onPress: () => {
          void deleteDocument({ spaceId, documentId })
            .unwrap()
            .then(() => router.back())
            .catch(() => undefined);
        },
      },
    ]);
  };

  const handleRetry = async () => {
    setRetryFailed(false);
    try {
      await retryDocument({ spaceId, documentId }).unwrap();
    } catch {
      setRetryFailed(true);
    }
  };

  const isArchived = spaceData?.space.archivedAt != null;
  const notFound = isError && readApiError(error).status === 404;

  return (
    <Screen
      scrollable
      offlineBanner={isOffline}
      offlineMessage={t('library.offlineBanner')}
      testID="note-detail-screen"
      header={
        <AppHeader
          title={doc ? isolateBidi(doc.title ?? doc.originalFilename) : ''}
          subtitle={doc?.author ? isolateBidi(doc.author) : undefined}
          onBack={() => router.back()}
          backLabel={t('detail.backA11y')}
        />
      }
    >
      <View style={{ gap: spacing.md, paddingBottom: spacing.xl }}>
        {isLoading && !doc ? (
          <StateView mode="loading" testID="note-detail-loading" />
        ) : notFound ? (
          <StateView
            mode="empty"
            title={t('detail.notFoundTitle')}
            description={t('detail.notFoundDescription')}
            testID="note-detail-not-found"
          />
        ) : isError && !doc ? (
          <StateView mode="error" onAction={() => void refetch()} testID="note-detail-error" />
        ) : doc ? (
          <>
            <StatusBadge state={doc.status} testID="note-detail-status" />

            {isActive ? (
              <View style={{ gap: spacing.xs }} testID="note-detail-progress">
                <AppText variant="caption" color="inkSecondary">
                  {t('detail.progressPercent', {
                    percent: formatNumber(
                      doc.latestJob?.progressPercent ?? doc.latestJobProgressPercent ?? 0,
                    ),
                  })}
                </AppText>
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: doc.latestJob?.progressPercent ?? doc.latestJobProgressPercent ?? 0,
                  }}
                  style={[
                    styles.progressTrack,
                    { backgroundColor: colors.bgSubtle, borderRadius: radius.full },
                  ]}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.max(4, doc.latestJob?.progressPercent ?? doc.latestJobProgressPercent ?? 0)}%`,
                        backgroundColor: colors.accentPrimary,
                        borderRadius: radius.full,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            {doc.status === 'failed' && doc.failureCode ? (
              <Surface variant="card" padding="md" radiusToken="lg">
                <AppText variant="body" color="statusDanger" testID="note-failure-message">
                  {t(`failure.${doc.failureCode}`)}
                </AppText>
              </Surface>
            ) : null}

            <Stepper doc={doc} language={language} />
            <Divider />

            <View style={{ gap: spacing.xs }}>
              {doc.title && doc.title !== doc.originalFilename ? (
                <AppText variant="caption" color="inkSecondary">
                  {`${t('detail.metadata.filename')}: ${isolateBidi(doc.originalFilename)}`}
                </AppText>
              ) : null}
              {doc.author ? (
                <AppText variant="caption" color="inkSecondary">
                  {`${t('detail.metadata.author')}: ${isolateBidi(doc.author)}`}
                </AppText>
              ) : null}
              <AppText
                variant="caption"
                color="inkSecondary"
              >{`${t('detail.metadata.format')}: ${doc.format.toUpperCase()}`}</AppText>
              <AppText
                variant="caption"
                color="inkSecondary"
              >{`${t('detail.metadata.size')}: ${formatBytes(doc.byteSize)}`}</AppText>
              {doc.pageCount !== null ? (
                <AppText
                  variant="caption"
                  color="inkSecondary"
                >{`${t('detail.metadata.pages')}: ${formatNumber(doc.pageCount)}`}</AppText>
              ) : null}
              {doc.chapterCount !== null ? (
                <AppText
                  variant="caption"
                  color="inkSecondary"
                >{`${t('detail.metadata.chapters')}: ${formatNumber(doc.chapterCount)}`}</AppText>
              ) : null}
              {doc.language ? (
                <AppText
                  variant="caption"
                  color="inkSecondary"
                >{`${t('detail.metadata.language')}: ${t(`detail.languages.${doc.language}`)}`}</AppText>
              ) : null}
              <AppText
                variant="caption"
                color="inkSecondary"
              >{`${t('detail.metadata.chunks')}: ${formatNumber(doc.chunkCount)}`}</AppText>
            </View>

            <View style={{ gap: spacing.sm }}>
              {doc.retryable && !isArchived ? (
                <Button
                  variant="primary"
                  fullWidth
                  leadingIcon={RotateCcw}
                  loading={isRetrying}
                  disabled={isOffline}
                  label={t('detail.retry')}
                  onPress={() => void handleRetry()}
                  testID="note-retry-button"
                />
              ) : null}
              {retryFailed ? (
                <AppText variant="subhead" color="statusDanger">
                  {t('detail.retryError')}
                </AppText>
              ) : null}
              <Button
                variant="destructive"
                fullWidth
                leadingIcon={Trash2}
                loading={isDeleting}
                disabled={isOffline}
                label={t('detail.remove')}
                onPress={confirmRemove}
                testID="note-remove-button"
              />
            </View>

            <Divider />
            <Button
              variant="secondary"
              fullWidth
              label={chunksOpen ? t('detail.chunks.hide') : t('detail.chunks.show')}
              onPress={() => setChunksOpen((open) => !open)}
              testID="note-chunks-toggle"
            />
            {chunksOpen ? (
              <View style={{ gap: spacing.ms }} testID="note-chunk-list">
                <AppText variant="sectionTitle">{t('detail.chunks.title')}</AppText>
                {jumpedChunkMissing ? (
                  <Surface
                    variant="subtle"
                    padding="sm"
                    radiusToken="md"
                    style={{ backgroundColor: colors.statusWarningSoft }}
                    testID="note-chunks-jump-missing-notice"
                  >
                    <AppText variant="caption" color="statusWarning">
                      {t('detail.chunks.jumpMissingNotice')}
                    </AppText>
                  </Surface>
                ) : null}
                {prevBefore !== null ? (
                  <Button
                    variant="secondary"
                    fullWidth
                    label={t('detail.chunks.loadPrevious')}
                    disabled={isLoadingChunkPage}
                    onPress={() => void loadPreviousChunks()}
                    testID="note-chunks-load-previous"
                  />
                ) : null}
                {chunkItems.length === 0 ? (
                  <AppText variant="subhead" color="inkSecondary">
                    {t('detail.chunks.empty')}
                  </AppText>
                ) : (
                  chunkItems.map((chunk) => {
                    const isHighlighted = highlightChunkId === chunk.id;
                    return (
                      <Surface
                        key={chunk.id}
                        variant="card"
                        padding="md"
                        radiusToken="md"
                        style={
                          isHighlighted
                            ? {
                                backgroundColor: colors.accentSoft,
                                borderColor: colors.accentPrimary,
                                borderWidth: 1.5,
                              }
                            : undefined
                        }
                        testID={isHighlighted ? `highlighted-chunk-${chunk.id}` : undefined}
                      >
                        <View style={{ gap: spacing.xs }}>
                          {chunk.sectionPath || chunk.chapterTitle ? (
                            <AppText variant="label" color="accentPrimary" numberOfLines={2}>
                              {isolateBidi(chunk.sectionPath ?? chunk.chapterTitle ?? '')}
                            </AppText>
                          ) : null}
                          <AppText variant="body">{chunk.content}</AppText>
                          <AppText variant="caption" color="inkSecondary">
                            {[
                              chunk.pageNumber !== null
                                ? chunk.pageEnd !== null && chunk.pageEnd > chunk.pageNumber
                                  ? t('detail.chunks.pageRange', {
                                      start: formatNumber(chunk.pageNumber),
                                      end: formatNumber(chunk.pageEnd),
                                    })
                                  : t('detail.chunks.page', {
                                      page: formatNumber(chunk.pageNumber),
                                    })
                                : null,
                              chunk.chapterIndex !== null
                                ? t('detail.chunks.chapter', {
                                    index: formatNumber(chunk.chapterIndex),
                                  })
                                : null,
                              chunk.lineStart && chunk.lineEnd
                                ? t('detail.chunks.lines', {
                                    start: formatNumber(chunk.lineStart),
                                    end: formatNumber(chunk.lineEnd),
                                  })
                                : null,
                              t('detail.chunks.tokens', { count: formatNumber(chunk.tokenCount) }),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </AppText>
                          {!isOffline ? (
                            <View style={{ alignItems: 'flex-start' }}>
                              <Button
                                variant="ghost"
                                size="sm"
                                leadingIcon={Bookmark}
                                label={tSaved('actions.saveBookmark')}
                                onPress={() => setBookmarkChunk(chunk)}
                                testID={`save-chunk-bookmark-${chunk.id}`}
                              />
                            </View>
                          ) : null}
                        </View>
                      </Surface>
                    );
                  })
                )}
                {nextAfter !== null ? (
                  <Button
                    variant="secondary"
                    fullWidth
                    label={t('detail.chunks.loadMore')}
                    onPress={() => void loadMoreChunks()}
                    testID="note-chunks-load-more"
                  />
                ) : null}
              </View>
            ) : null}
          </>
        ) : null}
      </View>

      <SaveBookmarkSheet
        isPresented={bookmarkChunk !== null}
        mode="create"
        initialTitle={
          bookmarkChunk && doc
            ? bookmarkChunk.sectionPath
              ? `${doc.title ?? doc.originalFilename} · ${bookmarkChunk.sectionPath}`
              : (doc.title ?? doc.originalFilename)
            : ''
        }
        isSubmitting={isSavingBookmark}
        onDismiss={() => setBookmarkChunk(null)}
        onSubmit={(values) => {
          if (!bookmarkChunk || isOffline) {
            return;
          }
          void createSavedItem({
            sourceChunkId: bookmarkChunk.id,
            title: values.title,
            userNote: values.userNote,
          })
            .unwrap()
            .then(() => setBookmarkChunk(null))
            .catch(() => undefined);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  stepRow: { flexDirection: 'row', alignItems: 'flex-start' },
  stepBody: { flex: 1 },
  dot: { width: 12, height: 12, marginTop: 4 },
  progressTrack: { height: 8, width: '100%', overflow: 'hidden' },
  progressFill: { height: 8 },
});
