/**
 * WHY SpacesLibraryScreen SYNCS LANGUAGE ONCE AFTER AUTH AND CLEARS activeSpaceId ON ARCHIVE:
 * 1. On initial GET /v1/me load, syncLanguageAfterAuth() pushes an explicit (auth) toggle
 *    via PATCH /v1/me or adopts the user's server preferredLanguage on a shared device.
 * 2. Archiving the currently active space immediately clears activeSpaceId so downstream
 *    note upload and chat screens never target an archived space.
 * 3. While offline, RTK Query's in-memory cache keeps loaded spaces readable beneath an
 *    inline offline banner while create, rename, archive, and restore actions disable cleanly.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  Archive,
  Bookmark,
  CheckCircle2,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  User,
} from 'lucide-react-native';
import { SYSTEM_LIMITS, type SpaceDto } from '@ai-companion/shared';
import { syncLanguageAfterAuth } from '@/core/auth/session-wipe';
import { formatNumber, isolateBidi, setAppLanguage } from '@/core/i18n';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { setActiveSpaceId, setSpacesStatusFilter } from '@/core/store/spaces-ui.slice';
import { useTheme } from '@/core/theme';
import { useGetMeQuery, useUpdateMeMutation } from '@/features/account/account.api';
import {
  useArchiveSpaceMutation,
  useCreateSpaceMutation,
  useListSpacesQuery,
  useRestoreSpaceMutation,
  useUpdateSpaceMutation,
} from '@/features/spaces/spaces.api';
import {
  AppHeader,
  AppText,
  BottomSheet,
  Button,
  Icon,
  IconButton,
  Screen,
  StateView,
  Surface,
  TextField,
} from '@/shared/ui';

export function SpacesLibraryScreen() {
  const { t } = useTranslation('spaces');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { colors, spacing, radius } = useTheme();

  const language = useAppSelector((state) => state.uiPreferences.language);
  const isOffline = useAppSelector((state) => state.auth.isOffline);
  const pendingLanguageSync = useAppSelector(
    (state) => state.auth.pendingUnauthenticatedLanguageSync,
  );
  const activeSpaceId = useAppSelector((state) => state.spacesUi.activeSpaceId);
  const statusFilter = useAppSelector((state) => state.spacesUi.statusFilter);

  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [accumulatedSpaces, setAccumulatedSpaces] = useState<SpaceDto[]>([]);

  const { data: meData } = useGetMeQuery();
  const [updateMe] = useUpdateMeMutation();
  const { data, isLoading, isError, refetch } = useListSpacesQuery({
    status: statusFilter,
    limit: 20,
    cursor,
  });

  const [createSpace, { isLoading: isCreating }] = useCreateSpaceMutation();
  const [updateSpace, { isLoading: isUpdating }] = useUpdateSpaceMutation();
  const [archiveSpace, { isLoading: isArchiving }] = useArchiveSpaceMutation();
  const [restoreSpace, { isLoading: isRestoring }] = useRestoreSpaceMutation();

  const hasSyncedLanguageRef = useRef(false);

  useEffect(() => {
    if (!meData || hasSyncedLanguageRef.current) {
      return;
    }
    hasSyncedLanguageRef.current = true;
    void syncLanguageAfterAuth({
      dispatch,
      localLanguage: language,
      serverLanguage: meData.profile.preferredLanguage,
      pendingUnauthenticatedLanguageSync: pendingLanguageSync,
      pushServerLanguage: async (nextLang) => {
        await updateMe({ preferredLanguage: nextLang }).unwrap();
      },
      applyLocalLanguage: async (nextLang) => {
        await setAppLanguage(nextLang, { dispatch });
      },
    }).catch(() => {
      // Non-fatal if offline during background preference sync.
    });
  }, [dispatch, language, meData, pendingLanguageSync, updateMe]);

  useEffect(() => {
    if (!data) {
      return;
    }
    if (!cursor) {
      setAccumulatedSpaces(data.items);
      return;
    }
    setAccumulatedSpaces((prev) => {
      const seen = new Set(prev.map((item) => item.id));
      const merged = [...prev];
      for (const item of data.items) {
        if (!seen.has(item.id)) {
          merged.push(item);
        }
      }
      return merged;
    });
  }, [cursor, data]);

  // Editor sheet state (create or rename)
  const [editorMode, setEditorMode] = useState<'create' | 'rename' | null>(null);
  const [editingSpace, setEditingSpace] = useState<SpaceDto | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [editorError, setEditorError] = useState<string | null>(null);

  // Overflow action menu sheet
  const [actionSpace, setActionSpace] = useState<SpaceDto | null>(null);

  const activeCount = data?.activeCount ?? 0;
  const maxActiveSpaces = data?.maxActiveSpaces ?? SYSTEM_LIMITS.maxActiveSpacesPerUser;
  const atLimit = activeCount >= maxActiveSpaces;

  const openCreateSheet = () => {
    setEditingSpace(null);
    setDraftName('');
    setDraftDescription('');
    setEditorError(null);
    setEditorMode('create');
  };

  const openRenameSheet = (space: SpaceDto) => {
    setActionSpace(null);
    setEditingSpace(space);
    setDraftName(space.name);
    setDraftDescription(space.description ?? '');
    setEditorError(null);
    setEditorMode('rename');
  };

  const handleSaveSpace = async () => {
    const trimmedName = draftName.trim();
    if (trimmedName.length === 0 || trimmedName.length > SYSTEM_LIMITS.maxSpaceNameLength) {
      setEditorError(t('sheet.nameRequired'));
      return;
    }

    setEditorError(null);
    const trimmedDesc = draftDescription.trim();

    try {
      if (editorMode === 'create') {
        const created = await createSpace({
          name: trimmedName,
          description: trimmedDesc.length > 0 ? trimmedDesc : null,
        }).unwrap();
        dispatch(setActiveSpaceId(created.space.id));
        setCursor(undefined);
        setEditorMode(null);
      } else if (editorMode === 'rename' && editingSpace) {
        await updateSpace({
          spaceId: editingSpace.id,
          body: {
            name: trimmedName,
            description: trimmedDesc.length > 0 ? trimmedDesc : null,
          },
        }).unwrap();
        setCursor(undefined);
        setEditorMode(null);
      }
    } catch (error: unknown) {
      const code = (error as { data?: { code?: string } })?.data?.code;
      if (code === 'SPACE_LIMIT_REACHED') {
        setEditorError(t('sheet.limitError'));
      } else {
        setEditorError(t('sheet.genericError'));
      }
    }
  };

  const handleArchiveSpace = async (space: SpaceDto) => {
    setActionSpace(null);
    try {
      await archiveSpace(space.id).unwrap();
      if (activeSpaceId === space.id) {
        dispatch(setActiveSpaceId(null));
      }
      setCursor(undefined);
    } catch {
      // Error surfaced via offline banner or retry.
    }
  };

  const handleRestoreSpace = async (space: SpaceDto) => {
    setActionSpace(null);
    try {
      await restoreSpace(space.id).unwrap();
      setCursor(undefined);
    } catch {
      // Error surfaced via retry or limit notice.
    }
  };

  const handleFilterChange = (nextFilter: 'active' | 'archived') => {
    if (nextFilter === statusFilter) {
      return;
    }
    setCursor(undefined);
    setAccumulatedSpaces([]);
    dispatch(setSpacesStatusFilter(nextFilter));
  };

  return (
    <Screen
      scrollable
      offlineBanner={isOffline}
      offlineMessage={t('offlineBanner')}
      testID="spaces-library-screen"
      header={
        <AppHeader
          title={t('title')}
          subtitle={t('subtitle', {
            active: formatNumber(activeCount),
            max: formatNumber(maxActiveSpaces),
          })}
          trailing={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
              <IconButton
                icon={Bookmark}
                variant="subtle"
                accessibilityLabel={t('savedButtonA11y')}
                onPress={() => router.push('/(app)/saved')}
                testID="open-saved-button"
              />
              <IconButton
                icon={User}
                variant="subtle"
                accessibilityLabel={t('accountButtonA11y')}
                onPress={() => router.push('/(app)/account')}
                testID="open-account-button"
              />
            </View>
          }
        />
      }
    >
      <View style={{ gap: spacing.md, paddingBottom: spacing.xl }}>
        <View style={[styles.controlsRow, { gap: spacing.sm }]}>
          <View
            style={[
              styles.segmentedTrack,
              {
                backgroundColor: colors.bgSubtle,
                borderRadius: radius.md,
                borderCurve: 'continuous',
                padding: spacing.xs,
                gap: spacing.xs,
              },
            ]}
          >
            {(['active', 'archived'] as const).map((tab) => {
              const selected = statusFilter === tab;
              return (
                <Pressable
                  key={tab}
                  onPress={() => handleFilterChange(tab)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  testID={`spaces-filter-${tab}`}
                  style={[
                    styles.segmentButton,
                    {
                      backgroundColor: selected ? colors.bgSurface : 'transparent',
                      borderRadius: radius.sm,
                      borderCurve: 'continuous',
                      paddingHorizontal: spacing.ms,
                    },
                  ]}
                >
                  <AppText variant="label" color={selected ? 'inkPrimary' : 'inkSecondary'}>
                    {t(`filters.${tab}`)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          <Button
            variant="primary"
            size="sm"
            leadingIcon={FolderPlus}
            label={t('actions.newSpace')}
            disabled={isOffline || atLimit}
            onPress={openCreateSheet}
            testID="new-space-button"
          />
        </View>

        {atLimit && statusFilter === 'active' ? (
          <View
            style={[
              styles.limitNote,
              {
                backgroundColor: colors.statusWarningSoft,
                borderRadius: radius.md,
                borderCurve: 'continuous',
                padding: spacing.ms,
              },
            ]}
          >
            <AppText variant="subhead" color="statusWarning">
              {t('limitReached')}
            </AppText>
          </View>
        ) : null}

        {isLoading && accumulatedSpaces.length === 0 ? (
          <StateView mode="loading" testID="spaces-loading-state" />
        ) : isError && accumulatedSpaces.length === 0 ? (
          <StateView mode="error" onAction={() => void refetch()} testID="spaces-error-state" />
        ) : accumulatedSpaces.length === 0 ? (
          <StateView
            mode="empty"
            title={statusFilter === 'active' ? t('empty.activeTitle') : t('empty.archivedTitle')}
            description={
              statusFilter === 'active'
                ? t('empty.activeDescription')
                : t('empty.archivedDescription')
            }
            actionLabel={
              statusFilter === 'active' && !isOffline ? t('actions.newSpace') : undefined
            }
            onAction={statusFilter === 'active' && !isOffline ? openCreateSheet : undefined}
            testID="spaces-empty-state"
          />
        ) : (
          <View style={{ gap: spacing.ms }}>
            {accumulatedSpaces.map((space) => {
              const isSelected = space.id === activeSpaceId;
              const isArchived = space.archivedAt !== null;
              return (
                <Pressable
                  key={space.id}
                  onPress={() => {
                    if (!isArchived) {
                      dispatch(setActiveSpaceId(space.id));
                    }
                    // Archived spaces stay openable (read only) so users can still inspect their notes.
                    router.push({
                      pathname: '/(app)/spaces/[spaceId]',
                      params: { spaceId: space.id },
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  testID={`space-card-${space.id}`}
                >
                  <Surface
                    variant="card"
                    padding="md"
                    radiusToken="lg"
                    style={
                      isSelected
                        ? { borderColor: colors.accentPrimary, borderWidth: 1.5 }
                        : undefined
                    }
                  >
                    <View style={[styles.cardRow, { gap: spacing.sm }]}>
                      <View style={[styles.cardContent, { gap: spacing.xs }]}>
                        <View style={[styles.titleRow, { gap: spacing.sm }]}>
                          <AppText
                            variant="sectionTitle"
                            color="inkPrimary"
                            numberOfLines={2}
                            style={styles.cardTitle}
                          >
                            {isolateBidi(space.name)}
                          </AppText>
                        </View>

                        {space.description ? (
                          <AppText variant="subhead" color="inkSecondary" numberOfLines={2}>
                            {isolateBidi(space.description)}
                          </AppText>
                        ) : null}

                        <View style={[styles.badgeRow, { gap: spacing.xs, marginTop: spacing.xs }]}>
                          {isSelected ? (
                            <View
                              style={[
                                styles.pill,
                                {
                                  backgroundColor: colors.accentSoft,
                                  borderRadius: radius.full,
                                  paddingHorizontal: spacing.sm,
                                  paddingVertical: spacing.xxs,
                                  gap: spacing.xs,
                                },
                              ]}
                            >
                              <Icon
                                icon={CheckCircle2}
                                size="sm"
                                color="accentPrimary"
                                decorative
                              />
                              <AppText variant="caption" color="accentPrimary">
                                {t('badges.selected')}
                              </AppText>
                            </View>
                          ) : null}

                          {isArchived ? (
                            <View
                              style={[
                                styles.pill,
                                {
                                  backgroundColor: colors.statusNeutralSoft,
                                  borderRadius: radius.full,
                                  paddingHorizontal: spacing.sm,
                                  paddingVertical: spacing.xxs,
                                },
                              ]}
                            >
                              <AppText variant="caption" color="statusNeutral">
                                {t('badges.archived')}
                              </AppText>
                            </View>
                          ) : null}
                        </View>
                      </View>

                      <IconButton
                        icon={MoreHorizontal}
                        variant="ghost"
                        disabled={isOffline}
                        accessibilityLabel={t('actions.moreOptionsA11y', {
                          name: space.name,
                        })}
                        onPress={() => setActionSpace(space)}
                        testID={`space-more-${space.id}`}
                      />
                    </View>
                  </Surface>
                </Pressable>
              );
            })}

            {data?.nextCursor ? (
              <Button
                variant="secondary"
                fullWidth
                disabled={isOffline}
                label={t('actions.loadMore')}
                onPress={() => setCursor(data.nextCursor ?? undefined)}
                testID="spaces-load-more-button"
              />
            ) : null}
          </View>
        )}
      </View>

      <BottomSheet
        isPresented={editorMode !== null}
        onDismiss={() => setEditorMode(null)}
        title={editorMode === 'rename' ? t('sheet.renameTitle') : t('sheet.createTitle')}
        testID="space-editor-sheet"
      >
        <View style={{ gap: spacing.md }}>
          <TextField
            label={t('sheet.nameLabel')}
            placeholder={t('sheet.namePlaceholder')}
            value={draftName}
            onChangeText={setDraftName}
            maxLength={SYSTEM_LIMITS.maxSpaceNameLength}
            errorText={editorError ?? undefined}
            testID="space-name-input"
          />

          <TextField
            label={t('sheet.descriptionLabel')}
            placeholder={t('sheet.descriptionPlaceholder')}
            value={draftDescription}
            onChangeText={setDraftDescription}
            maxLength={SYSTEM_LIMITS.maxSpaceDescriptionLength}
            multiline
            testID="space-description-input"
          />

          <View style={[styles.sheetActions, { gap: spacing.sm }]}>
            <Button
              variant="secondary"
              label={t('actions.cancel')}
              onPress={() => setEditorMode(null)}
            />
            <Button
              variant="primary"
              loading={isCreating || isUpdating}
              label={editorMode === 'rename' ? t('actions.save') : t('actions.create')}
              onPress={() => void handleSaveSpace()}
              testID="space-editor-submit-button"
            />
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        isPresented={actionSpace !== null}
        onDismiss={() => setActionSpace(null)}
        title={actionSpace ? isolateBidi(actionSpace.name) : t('sheet.actionsTitle')}
        testID="space-actions-sheet"
      >
        {actionSpace ? (
          <View style={{ gap: spacing.sm }}>
            <Button
              variant="secondary"
              fullWidth
              leadingIcon={Pencil}
              label={t('actions.rename')}
              onPress={() => openRenameSheet(actionSpace)}
              testID="space-action-rename"
            />
            {actionSpace.archivedAt === null ? (
              <Button
                variant="destructive"
                fullWidth
                loading={isArchiving}
                leadingIcon={Archive}
                label={t('actions.archive')}
                onPress={() => void handleArchiveSpace(actionSpace)}
                testID="space-action-archive"
              />
            ) : (
              <Button
                variant="primary"
                fullWidth
                loading={isRestoring}
                disabled={atLimit}
                leadingIcon={RotateCcw}
                label={t('actions.restore')}
                onPress={() => void handleRestoreSpace(actionSpace)}
                testID="space-action-restore"
              />
            )}
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  segmentedTrack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  segmentButton: {
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
  },
  limitNote: {
    width: '100%',
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  cardContent: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardTitle: {
    flexShrink: 1,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sheetActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
