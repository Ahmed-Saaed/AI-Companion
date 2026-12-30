/**
 * WHY CONVERSATION HISTORY PAGINATES INSIDE A BOUNDED SHEET:
 * Loading only 20 conversation summaries per cursor page keeps memory flat for prolific
 * readers while letting them switch, rename, or delete threads directly from ChatScreen.
 */
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { MessageSquarePlus, Pencil, Trash2 } from 'lucide-react-native';
import { RAG_CONFIG, type ConversationSummaryDto } from '@ai-companion/shared';
import { formatDate, isolateBidi } from '@/core/i18n';
import { useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { AppText, BottomSheet, Button, IconButton, Surface, TextField } from '@/shared/ui';

export interface ConversationHistorySheetProps {
  readonly isPresented: boolean;
  readonly conversations: readonly ConversationSummaryDto[];
  readonly activeConversationId: string | null;
  readonly hasMore: boolean;
  readonly isLoadingMore: boolean;
  readonly isOffline: boolean;
  readonly isArchived: boolean;
  readonly isStreamingActive: boolean;
  readonly onDismiss: () => void;
  readonly onSelectConversation: (conversationId: string) => void;
  readonly onCreateNew: () => void;
  readonly onLoadMore: () => void;
  readonly onRenameConversation: (conversationId: string, title: string) => Promise<void>;
  readonly onDeleteConversation: (conversationId: string) => Promise<void>;
}

export function ConversationHistorySheet({
  isPresented,
  conversations,
  activeConversationId,
  hasMore,
  isLoadingMore,
  isOffline,
  isArchived,
  isStreamingActive,
  onDismiss,
  onSelectConversation,
  onCreateNew,
  onLoadMore,
  onRenameConversation,
  onDeleteConversation,
}: ConversationHistorySheetProps) {
  const { t } = useTranslation('chat');
  const { colors, spacing, radius } = useTheme();
  const language = useAppSelector((state) => state.uiPreferences.language);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isMutating, setIsMutating] = useState(false);

  const startRename = (conv: ConversationSummaryDto) => {
    setRenamingId(conv.id);
    setRenameDraft(conv.title);
  };

  const commitRename = async () => {
    if (!renamingId || isMutating) {
      return;
    }
    const trimmed = renameDraft.trim();
    if (trimmed.length === 0) {
      return;
    }
    setIsMutating(true);
    try {
      await onRenameConversation(renamingId, trimmed);
      setRenamingId(null);
      setRenameDraft('');
    } finally {
      setIsMutating(false);
    }
  };

  return (
    <BottomSheet
      isPresented={isPresented}
      onDismiss={() => {
        setRenamingId(null);
        onDismiss();
      }}
      title={t('history.title')}
      testID="conversation-history-sheet"
    >
      <View style={[styles.container, { gap: spacing.ms }]}>
        {!isArchived ? (
          <Button
            variant="primary"
            fullWidth
            leadingIcon={MessageSquarePlus}
            label={t('header.newChat')}
            disabled={isOffline || isStreamingActive}
            onPress={() => {
              onDismiss();
              onCreateNew();
            }}
            testID="history-new-chat-button"
          />
        ) : null}

        {renamingId ? (
          <Surface variant="subtle" padding="md" radiusToken="md">
            <View style={{ gap: spacing.sm }}>
              <TextField
                label={t('history.renameTitle')}
                placeholder={t('history.renamePlaceholder')}
                value={renameDraft}
                onChangeText={setRenameDraft}
                maxLength={RAG_CONFIG.maxConversationTitleChars}
                testID="history-rename-input"
              />
              <View style={[styles.row, { gap: spacing.sm }]}>
                <View style={styles.flex}>
                  <Button
                    variant="secondary"
                    fullWidth
                    label={t('history.cancel')}
                    onPress={() => setRenamingId(null)}
                    disabled={isMutating}
                  />
                </View>
                <View style={styles.flex}>
                  <Button
                    variant="primary"
                    fullWidth
                    label={t('history.save')}
                    onPress={() => void commitRename()}
                    loading={isMutating}
                    disabled={renameDraft.trim().length === 0}
                    testID="history-rename-save-button"
                  />
                </View>
              </View>
            </View>
          </Surface>
        ) : null}

        <ScrollView style={styles.scrollArea} contentContainerStyle={{ gap: spacing.sm }}>
          {conversations.length === 0 ? (
            <AppText variant="subhead" color="inkSecondary">
              {t('history.empty')}
            </AppText>
          ) : (
            conversations.map((conv) => {
              const isCurrent = conv.id === activeConversationId;
              return (
                <Surface
                  key={conv.id}
                  variant={isCurrent ? 'subtle' : 'card'}
                  padding="sm"
                  radiusToken="md"
                  testID={`history-item-${conv.id}`}
                >
                  <View style={[styles.row, { gap: spacing.xs }]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: isCurrent }}
                      disabled={isStreamingActive && !isCurrent}
                      onPress={() => {
                        onSelectConversation(conv.id);
                        onDismiss();
                      }}
                      style={[styles.itemPress, { borderRadius: radius.sm }]}
                      testID={`history-select-${conv.id}`}
                    >
                      <View style={{ gap: spacing.xxs }}>
                        <View style={[styles.titleRow, { gap: spacing.xs }]}>
                          <AppText
                            variant="bodyMedium"
                            color={isCurrent ? 'accentPrimary' : 'inkPrimary'}
                            numberOfLines={1}
                            style={styles.flex}
                          >
                            {isolateBidi(conv.title)}
                          </AppText>
                          {isCurrent ? (
                            <View
                              style={{
                                backgroundColor: colors.accentSoft,
                                borderRadius: radius.full,
                                paddingHorizontal: spacing.sm,
                                paddingVertical: spacing.xxs,
                              }}
                            >
                              <AppText variant="caption" color="accentPrimary">
                                {t('history.activeBadge')}
                              </AppText>
                            </View>
                          ) : null}
                        </View>
                        <AppText variant="caption" color="inkSecondary">
                          {formatDate(conv.updatedAt, 'short', language)}
                        </AppText>
                      </View>
                    </Pressable>

                    {!isArchived ? (
                      <IconButton
                        icon={Pencil}
                        variant="ghost"
                        accessibilityLabel={t('history.rename')}
                        disabled={isOffline || isStreamingActive}
                        onPress={() => startRename(conv)}
                        testID={`history-rename-${conv.id}`}
                      />
                    ) : null}
                    <IconButton
                      icon={Trash2}
                      variant="ghost"
                      accessibilityLabel={t('history.delete')}
                      disabled={isOffline || isStreamingActive}
                      onPress={() => void onDeleteConversation(conv.id)}
                      testID={`history-delete-${conv.id}`}
                    />
                  </View>
                </Surface>
              );
            })
          )}

          {hasMore ? (
            <Button
              variant="secondary"
              fullWidth
              label={t('history.loadMore')}
              loading={isLoadingMore}
              onPress={onLoadMore}
              testID="history-load-more-button"
            />
          ) : null}
        </ScrollView>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  container: {
    maxHeight: '75%',
  },
  scrollArea: {
    flexShrink: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemPress: {
    flex: 1,
    minHeight: 48,
    justifyContent: 'center',
    paddingVertical: 4,
  },
  flex: {
    flex: 1,
  },
});
