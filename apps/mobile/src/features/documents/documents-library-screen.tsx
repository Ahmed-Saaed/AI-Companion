/**
 * WHY THE FIRST PAGE POLLS BUT LATER PAGES ARE FETCHED ON DEMAND:
 * New and processing notes always sit at the top (newest first), so polling only page one
 * keeps their status badges live. Older pages are loaded lazily and merged by id (page one
 * wins), which avoids refetching hundreds of rows every 2 seconds.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { BookOpen, FileText, Plus } from 'lucide-react-native';
import type { DocumentDto } from '@ai-companion/shared';
import { formatNumber, isolateBidi } from '@/core/i18n';
import { useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { useGetMeQuery } from '@/features/account/account.api';
import { useGetSpaceQuery } from '@/features/spaces/spaces.api';
import {
  AppHeader,
  AppText,
  Button,
  Icon,
  Screen,
  StateView,
  StatusBadge,
  Surface,
} from '@/shared/ui';
import { AddNoteSheet } from './add-note-sheet';
import { useLazyListDocumentsQuery, useListDocumentsQuery } from './documents.api';
import {
  ACTIVE_POLL_INTERVAL_MS,
  formatBytes,
  formatDateTime,
  useIsAppForeground,
} from './documents-helpers';

export function DocumentsLibraryScreen() {
  const { t } = useTranslation('documents');
  const { t: tChat } = useTranslation('chat');
  const router = useRouter();
  const { colors, radius, spacing } = useTheme();
  const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
  const language = useAppSelector((state) => state.uiPreferences.language);
  const isOffline = useAppSelector((state) => state.auth.isOffline);
  const foreground = useIsAppForeground();

  const { data: meData } = useGetMeQuery();
  const { data: spaceData } = useGetSpaceQuery(spaceId);
  const [pollingInterval, setPollingInterval] = useState(0);
  const { data, isLoading, isError, refetch } = useListDocumentsQuery(
    { spaceId, limit: 20 },
    { pollingInterval, skip: !spaceId },
  );
  const [loadPage] = useLazyListDocumentsQuery();
  const [extraItems, setExtraItems] = useState<DocumentDto[]>([]);
  const [extraCursor, setExtraCursor] = useState<string | null | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    setPollingInterval(data?.hasActiveJobs && foreground ? ACTIVE_POLL_INTERVAL_MS : 0);
  }, [data?.hasActiveJobs, foreground]);

  const items = useMemo(() => {
    const seen = new Set((data?.items ?? []).map((item) => item.id));
    return [...(data?.items ?? []), ...extraItems.filter((item) => !seen.has(item.id))];
  }, [data?.items, extraItems]);

  const nextCursor = extraCursor === undefined ? (data?.nextCursor ?? null) : extraCursor;
  const isArchived = spaceData?.space.archivedAt != null;

  const loadMore = async () => {
    if (!nextCursor) {
      return;
    }
    const page = await loadPage({ spaceId, limit: 20, cursor: nextCursor }).unwrap();
    setExtraItems((prev) => [...prev, ...page.items]);
    setExtraCursor(page.nextCursor);
  };

  return (
    <Screen
      scrollable
      offlineBanner={isOffline}
      offlineMessage={t('library.offlineBanner')}
      testID="documents-library-screen"
      header={
        <AppHeader
          title={spaceData ? isolateBidi(spaceData.space.name) : t('library.subtitle')}
          subtitle={t('library.subtitle')}
          onBack={() => router.back()}
          backLabel={t('library.backA11y')}
          trailing={
            isArchived ? undefined : (
              <Button
                variant="primary"
                size="sm"
                leadingIcon={Plus}
                label={t('library.addNote')}
                disabled={isOffline}
                onPress={() => setSheetOpen(true)}
                testID="add-note-button"
              />
            )
          }
        />
      }
    >
      <View style={{ gap: spacing.md, paddingBottom: spacing.xl }}>
        {/* Space-level Notes | Chat switcher */}
        <View
          style={{
            flexDirection: 'row',
            backgroundColor: colors.bgSurface,
            borderColor: colors.borderHairline,
            borderWidth: StyleSheet.hairlineWidth,
            borderRadius: radius.md,
            padding: spacing.xxs,
            gap: spacing.xs,
          }}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: true }}
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.accentPrimary,
              borderRadius: radius.sm,
            }}
            testID="space-tab-notes"
          >
            <AppText variant="label" color="accentOnPrimary">
              {tChat('tabs.notes')}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: false }}
            onPress={() =>
              router.replace({
                pathname: '/(app)/spaces/[spaceId]/search',
                params: { spaceId },
              })
            }
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radius.sm,
            }}
            testID="space-tab-search"
          >
            <AppText variant="label" color="inkSecondary">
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
            style={{
              flex: 1,
              minHeight: 40,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radius.sm,
            }}
            testID="space-tab-chat"
          >
            <AppText variant="label" color="inkSecondary">
              {tChat('tabs.chat')}
            </AppText>
          </Pressable>
        </View>

        {isArchived ? (
          <AppText variant="subhead" color="statusWarning" testID="archived-notice">
            {t('library.archivedNotice')}
          </AppText>
        ) : null}
        {data?.hasActiveJobs ? (
          <AppText variant="caption" color="inkSecondary">
            {t('library.processingHint')}
          </AppText>
        ) : null}

        {isLoading && items.length === 0 ? (
          <StateView mode="loading" testID="documents-loading-state" />
        ) : isError && items.length === 0 ? (
          <StateView mode="error" onAction={() => void refetch()} testID="documents-error-state" />
        ) : items.length === 0 ? (
          <StateView
            mode="empty"
            title={t('library.emptyTitle')}
            description={t('library.emptyDescription')}
            actionLabel={!isArchived && !isOffline ? t('library.addNote') : undefined}
            onAction={!isArchived && !isOffline ? () => setSheetOpen(true) : undefined}
            testID="documents-empty-state"
          />
        ) : (
          <View style={{ gap: spacing.ms }}>
            {items.map((doc) => {
              const isBook = doc.format === 'pdf' || doc.format === 'epub';
              const displayTitle = doc.title ?? doc.originalFilename;
              const isProcessing =
                doc.status === 'queued' ||
                doc.status === 'extracting' ||
                doc.status === 'chunking' ||
                doc.status === 'embedding';
              const progressPercent = doc.latestJobProgressPercent ?? 0;
              const metaParts = [
                formatBytes(doc.byteSize),
                doc.pageCount
                  ? t('library.pagesCount', { count: formatNumber(doc.pageCount) })
                  : null,
                doc.chapterCount
                  ? t('library.chaptersCount', { count: formatNumber(doc.chapterCount) })
                  : null,
                formatDateTime(doc.createdAt, language),
              ].filter(Boolean);

              return (
                <Pressable
                  key={doc.id}
                  accessibilityRole="button"
                  accessibilityLabel={t('library.openNoteA11y', { name: displayTitle })}
                  onPress={() =>
                    router.push({
                      pathname: '/(app)/spaces/[spaceId]/documents/[documentId]',
                      params: { spaceId, documentId: doc.id },
                    })
                  }
                  testID={`document-row-${doc.id}`}
                >
                  <Surface variant="card" padding="md" radiusToken="lg">
                    <View style={[styles.row, { gap: spacing.sm }]}>
                      <Icon
                        icon={isBook ? BookOpen : FileText}
                        size="md"
                        color={isBook ? 'accentPrimary' : 'inkSecondary'}
                        decorative
                      />
                      <View style={[styles.rowBody, { gap: spacing.xs }]}>
                        <View style={[styles.titleRow, { gap: spacing.xs }]}>
                          <AppText variant="sectionTitle" numberOfLines={2} style={styles.rowBody}>
                            {isolateBidi(displayTitle)}
                          </AppText>
                          <View
                            style={[
                              styles.formatBadge,
                              {
                                backgroundColor: isBook ? colors.accentSoft : colors.bgSubtle,
                                borderRadius: radius.sm,
                                paddingHorizontal: spacing.xs,
                                paddingVertical: 2,
                              },
                            ]}
                            testID={`document-format-${doc.id}`}
                          >
                            <AppText
                              variant="caption"
                              color={isBook ? 'accentPrimary' : 'inkSecondary'}
                            >
                              {doc.format.toUpperCase()}
                            </AppText>
                          </View>
                        </View>
                        {doc.author ? (
                          <AppText variant="subhead" color="inkSecondary" numberOfLines={1}>
                            {isolateBidi(doc.author)}
                          </AppText>
                        ) : null}
                        <AppText variant="caption" color="inkSecondary">
                          {metaParts.join(' · ')}
                        </AppText>
                        <StatusBadge state={doc.status} testID={`document-status-${doc.id}`} />
                        {isProcessing ? (
                          <View
                            accessibilityRole="progressbar"
                            accessibilityValue={{ min: 0, max: 100, now: progressPercent }}
                            style={[
                              styles.progressTrack,
                              { backgroundColor: colors.bgSubtle, borderRadius: radius.full },
                            ]}
                            testID={`document-progress-${doc.id}`}
                          >
                            <View
                              style={[
                                styles.progressFill,
                                {
                                  width: `${Math.max(4, progressPercent)}%`,
                                  backgroundColor: colors.accentPrimary,
                                  borderRadius: radius.full,
                                },
                              ]}
                            />
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </Surface>
                </Pressable>
              );
            })}
            {nextCursor ? (
              <Button
                variant="secondary"
                fullWidth
                label={t('library.loadMore')}
                onPress={() => void loadMore()}
                testID="documents-load-more-button"
              />
            ) : null}
          </View>
        )}
      </View>

      {meData && spaceId ? (
        <AddNoteSheet
          isPresented={sheetOpen}
          onDismiss={() => setSheetOpen(false)}
          userId={meData.user.id}
          spaceId={spaceId}
          onAccepted={() => setSheetOpen(false)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  rowBody: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  formatBadge: { alignSelf: 'flex-start' },
  progressTrack: { height: 6, width: '100%', overflow: 'hidden', marginTop: 2 },
  progressFill: { height: 6 },
});
