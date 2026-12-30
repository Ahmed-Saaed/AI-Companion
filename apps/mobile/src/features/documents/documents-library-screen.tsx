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
import { FileText, Plus } from 'lucide-react-native';
import type { DocumentDto } from '@ai-companion/shared';
import { isolateBidi } from '@/core/i18n';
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
  const router = useRouter();
  const { spacing } = useTheme();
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
            {items.map((doc) => (
              <Pressable
                key={doc.id}
                accessibilityRole="button"
                accessibilityLabel={t('library.openNoteA11y', { name: doc.originalFilename })}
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
                    <Icon icon={FileText} size="md" color="inkSecondary" decorative />
                    <View style={[styles.rowBody, { gap: spacing.xs }]}>
                      <AppText variant="sectionTitle" numberOfLines={2}>
                        {isolateBidi(doc.originalFilename)}
                      </AppText>
                      <AppText variant="caption" color="inkSecondary">
                        {`${formatBytes(doc.byteSize)} · ${formatDateTime(doc.createdAt, language)}`}
                      </AppText>
                      <StatusBadge state={doc.status} testID={`document-status-${doc.id}`} />
                    </View>
                  </View>
                </Surface>
              </Pressable>
            ))}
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
});
