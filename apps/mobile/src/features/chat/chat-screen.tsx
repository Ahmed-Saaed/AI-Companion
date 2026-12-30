/**
 * WHY THIS CHAT SCREEN PAIRS REDUX chatStreamSlice WITH RTK QUERY MESSAGES:
 * Persisted turns come from GET /v1/spaces/:spaceId/conversations/:id/messages via RTK Query,
 * while the in-flight streaming answer renders smoothly from Redux `chatStreamSlice`. On any
 * terminal SSE event (or `410 STREAM_EXPIRED`), RTK Query refetches the authoritative Postgres
 * rows and clears the transient stream buffer without UI flicker.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Bookmark, History, MessageSquarePlus, RefreshCw, Send, Square } from 'lucide-react-native';
import {
  createEntityId,
  RAG_CONFIG,
  type ChatMessageDto,
  type ConversationSummaryDto,
  type MessageCitationDto,
} from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';
import { performLocalSessionWipe } from '@/core/auth/session-wipe';
import { formatNumber, isolateBidi } from '@/core/i18n';
import {
  applyStreamEvent,
  resetChatStreamState,
  setStreamCancelling,
  setStreamReconnecting,
  setStreamTransportError,
  startStreamAttempt,
} from '@/core/store/chat-stream.slice';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { useGetMeQuery } from '@/features/account/account.api';
import { useGetSpaceQuery } from '@/features/spaces/spaces.api';
import {
  AppHeader,
  AppText,
  Button,
  CitationChip,
  IconButton,
  Screen,
  StateView,
  Surface,
  TextField,
} from '@/shared/ui';
import {
  chatApi,
  useCancelGenerationMutation,
  useCreateConversationMutation,
  useDeleteConversationMutation,
  useLazyListConversationsQuery,
  useLazyListMessagesQuery,
  useListConversationsQuery,
  useListMessagesQuery,
  useUpdateConversationMutation,
} from './chat.api';
import { clearChatDraft, readChatDraft, writeChatDraft } from './chat-draft';
import { runChatStreamWithReconnect } from './chat-sse-client';
import { CitationInspectorSheet } from './citation-inspector-sheet';
import { ConversationHistorySheet } from './conversation-history-sheet';
import { InlineCitedText } from './inline-cited-text';
import { SaveBookmarkSheet } from '@/features/saved/save-bookmark-sheet';
import { useCreateSavedItemMutation } from '@/features/saved/saved.api';

export function ChatScreen() {
  const { t } = useTranslation('chat');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { colors, spacing, radius } = useTheme();
  const {
    spaceId,
    conversationId: routeConversationId,
    newChat: routeNewChat,
  } = useLocalSearchParams<{
    spaceId: string;
    conversationId?: string;
    newChat?: string;
  }>();
  const forceNewChat = routeNewChat === '1';

  const language = useAppSelector((state) => state.uiPreferences.language);
  const isOffline = useAppSelector((state) => state.auth.isOffline);
  const stream = useAppSelector((state) => state.chatStream);

  const { data: meData } = useGetMeQuery();
  const userId = meData?.user.id;
  const { data: spaceData } = useGetSpaceQuery(spaceId);
  const isArchived = spaceData?.space.archivedAt != null;

  const {
    data: convListData,
    isLoading: isLoadingConvs,
    isError: isConvError,
    refetch: refetchConvs,
  } = useListConversationsQuery({ spaceId, limit: 20 }, { skip: !spaceId });

  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    forceNewChat ? null : (routeConversationId ?? null),
  );
  const [accumulatedConvs, setAccumulatedConvs] = useState<ConversationSummaryDto[]>([]);
  const [convsNextCursor, setConvsNextCursor] = useState<string | null>(null);
  const [olderMessages, setOlderMessages] = useState<ChatMessageDto[]>([]);
  const [messagesNextCursor, setMessagesNextCursor] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [selectedCitation, setSelectedCitation] = useState<MessageCitationDto | null>(null);
  const [bookmarkTarget, setBookmarkTarget] = useState<
    | { readonly kind: 'message'; readonly id: string; readonly title: string }
    | { readonly kind: 'chunk'; readonly id: string; readonly title: string }
    | null
  >(null);

  const [fetchMoreConvs, { isFetching: isLoadingMoreConvs }] = useLazyListConversationsQuery();
  const [fetchOlderMessages, { isFetching: isLoadingOlderMessages }] = useLazyListMessagesQuery();
  const [createConversation, { isLoading: isCreatingConv }] = useCreateConversationMutation();
  const [updateConversation] = useUpdateConversationMutation();
  const [deleteConversation] = useDeleteConversationMutation();
  const [cancelGeneration] = useCancelGenerationMutation();
  const [createSavedItem, { isLoading: isSavingBookmark }] = useCreateSavedItemMutation();

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  useEffect(() => {
    if (forceNewChat) {
      setActiveConversationId(null);
      return;
    }
    if (routeConversationId && routeConversationId !== activeConversationId) {
      setActiveConversationId(routeConversationId);
    }
  }, [forceNewChat, routeConversationId, activeConversationId]);

  useEffect(() => {
    if (convListData) {
      setAccumulatedConvs(convListData.items);
      setConvsNextCursor(convListData.nextCursor);
    }
  }, [convListData]);

  // Hydrate persisted draft per (userId, spaceId, activeConversationId) so each thread keeps its own draft.
  useEffect(() => {
    if (userId && spaceId) {
      setDraft(readChatDraft(userId, spaceId, activeConversationId));
    }
  }, [userId, spaceId, activeConversationId]);

  // Reset paginated older messages whenever switching conversations.
  useEffect(() => {
    setOlderMessages([]);
    setMessagesNextCursor(null);
  }, [activeConversationId]);

  // Select the most recent conversation automatically when conversations load,
  // unless the user navigated here with ?newChat=1 (e.g. from Search "Ask in chat").
  useEffect(() => {
    if (!forceNewChat && !activeConversationId && convListData && convListData.items.length > 0) {
      setActiveConversationId(convListData.items[0]!.id);
    }
  }, [forceNewChat, activeConversationId, convListData]);

  const {
    data: messagesData,
    isLoading: isLoadingMessages,
    refetch: refetchMessages,
  } = useListMessagesQuery(
    { spaceId, conversationId: activeConversationId ?? '', limit: 30 },
    { skip: !spaceId || !activeConversationId },
  );

  useEffect(() => {
    if (messagesData && olderMessages.length === 0) {
      setMessagesNextCursor(messagesData.nextCursor);
    }
  }, [messagesData, olderMessages.length]);

  // Abort active reader cleanly on unmount without cancelling server-side generation.
  useEffect(() => {
    return () => {
      abortRef.current?.abort('unmount');
    };
  }, []);

  // Re-sync messages when app returns to foreground during or after a stream.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && activeConversationId) {
        void refetchMessages();
      }
    });
    return () => sub.remove();
  }, [activeConversationId, refetchMessages]);

  const isStreamingActive =
    stream.status === 'connecting' ||
    stream.status === 'streaming' ||
    stream.status === 'reconnecting' ||
    stream.status === 'cancelling';

  const indexedDocumentCount = convListData?.indexedDocumentCount ?? 0;

  const handleDraftChange = (nextText: string) => {
    setDraft(nextText);
    writeChatDraft(userId, spaceId, nextText, activeConversationId);
  };

  const handleLoadMoreConversations = async () => {
    if (!spaceId || !convsNextCursor || isLoadingMoreConvs) {
      return;
    }
    try {
      const page = await fetchMoreConvs({
        spaceId,
        limit: 20,
        cursor: convsNextCursor,
      }).unwrap();
      setAccumulatedConvs((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...page.items.filter((c) => !seen.has(c.id))];
      });
      setConvsNextCursor(page.nextCursor);
    } catch {
      // Handled via retry or offline banner.
    }
  };

  const handleLoadOlderMessages = async () => {
    if (!spaceId || !activeConversationId || !messagesNextCursor || isLoadingOlderMessages) {
      return;
    }
    try {
      const page = await fetchOlderMessages({
        spaceId,
        conversationId: activeConversationId,
        limit: 30,
        beforeCursor: messagesNextCursor,
      }).unwrap();
      setOlderMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...page.items.filter((m) => !seen.has(m.id)), ...prev];
      });
      setMessagesNextCursor(page.nextCursor);
    } catch {
      // Handled via retry or offline banner.
    }
  };

  const handleRenameConversation = async (conversationId: string, title: string) => {
    if (!spaceId || isOffline || isArchived) {
      return;
    }
    const updated = await updateConversation({
      spaceId,
      conversationId,
      body: { title },
    }).unwrap();
    setAccumulatedConvs((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleDeleteConversation = async (conversationId: string) => {
    if (!spaceId || isOffline || isStreamingActive) {
      return;
    }
    await deleteConversation({ spaceId, conversationId }).unwrap();
    clearChatDraft(userId, spaceId, conversationId);
    setAccumulatedConvs((prev) => prev.filter((c) => c.id !== conversationId));
    if (activeConversationId === conversationId) {
      dispatch(resetChatStreamState());
      const remaining = accumulatedConvs.filter((c) => c.id !== conversationId);
      setActiveConversationId(remaining[0]?.id ?? null);
    }
  };

  const handleSubmitBookmark = async (values: {
    readonly title: string;
    readonly userNote: string | null;
  }) => {
    if (!bookmarkTarget || isOffline) {
      return;
    }
    try {
      await createSavedItem(
        bookmarkTarget.kind === 'message'
          ? { sourceMessageId: bookmarkTarget.id, title: values.title, userNote: values.userNote }
          : { sourceChunkId: bookmarkTarget.id, title: values.title, userNote: values.userNote },
      ).unwrap();
      setBookmarkTarget(null);
    } catch {
      // Keep sheet open for retry.
    }
  };

  const handleNewChat = async () => {
    if (!spaceId || isArchived || isOffline) {
      return;
    }
    abortRef.current?.abort('switch_conversation');
    dispatch(resetChatStreamState());
    try {
      const created = await createConversation({ spaceId }).unwrap();
      setActiveConversationId(created.id);
    } catch {
      // Handled by RTK Query error state.
    }
  };

  const startQuestionStream = useCallback(
    async (questionText: string, existingConversationId: string | null) => {
      if (!spaceId || isArchived || isOffline) {
        return;
      }
      const trimmed = questionText.trim();
      if (trimmed.length === 0) {
        return;
      }

      let convId = existingConversationId;
      if (!convId) {
        try {
          const created = await createConversation({ spaceId }).unwrap();
          convId = created.id;
          setActiveConversationId(convId);
        } catch {
          return;
        }
      }

      const clientRequestId = createEntityId();
      dispatch(
        startStreamAttempt({
          conversationId: convId,
          clientRequestId,
          userText: trimmed,
        }),
      );

      clearChatDraft(userId, spaceId, existingConversationId);
      if (convId !== existingConversationId) {
        clearChatDraft(userId, spaceId, convId);
      }
      setDraft('');

      abortRef.current?.abort('new_stream');
      const controller = new AbortController();
      abortRef.current = controller;

      let sawTerminal = false;
      await runChatStreamWithReconnect({
        spaceId,
        conversationId: convId,
        requestBody: {
          content: trimmed,
          clientRequestId,
        },
        language,
        signal: controller.signal,
        onEvent: (evt) => {
          dispatch(applyStreamEvent(evt));
          if (evt.type === 'completed' || evt.type === 'failed' || evt.type === 'cancelled') {
            sawTerminal = true;
          }
        },
        onReconnecting: (attempt) => {
          dispatch(setStreamReconnecting({ attempt }));
        },
        onStreamExpired: () => {
          dispatch(resetChatStreamState());
          dispatch(
            chatApi.util.invalidateTags([
              { type: 'Conversation', id: `MESSAGES:${convId}` },
              { type: 'Conversation', id: `LIST:${spaceId}` },
            ]),
          );
        },
        onAuthRevoked: async (noticeKey) => {
          controller.abort('auth_revoked');
          await performLocalSessionWipe({
            dispatch,
            resetApiStateAction: () => baseApi.util.resetApiState(),
            noticeKey,
          });
        },
        onTransportError: (err) => {
          dispatch(setStreamTransportError(err));
        },
      });

      if (sawTerminal) {
        dispatch(
          chatApi.util.invalidateTags([
            { type: 'Conversation', id: `MESSAGES:${convId}` },
            { type: 'Conversation', id: `LIST:${spaceId}` },
          ]),
        );
        dispatch(resetChatStreamState());
      }
    },
    [spaceId, isArchived, isOffline, createConversation, dispatch, userId, language],
  );

  const handleStop = async () => {
    if (!stream.generationId) {
      abortRef.current?.abort('user_stop');
      dispatch(resetChatStreamState());
      return;
    }
    dispatch(setStreamCancelling());
    try {
      await cancelGeneration({ generationId: stream.generationId }).unwrap();
    } catch {
      // Stream will still settle or abort cleanly.
    }
  };

  const persistedMessages = useMemo(() => {
    const latest = messagesData?.items ?? [];
    if (olderMessages.length === 0) {
      return latest;
    }
    const seen = new Set(olderMessages.map((m) => m.id));
    return [...olderMessages, ...latest.filter((m) => !seen.has(m.id))];
  }, [olderMessages, messagesData?.items]);
  const showLiveBubble =
    stream.status !== 'idle' &&
    stream.conversationId === activeConversationId &&
    (isStreamingActive || stream.status === 'failed' || stream.status === 'cancelled');

  const findPrecedingUserPrompt = (failedMsg: ChatMessageDto): string | null => {
    const idx = persistedMessages.findIndex((m) => m.id === failedMsg.id);
    for (let i = idx - 1; i >= 0; i -= 1) {
      const candidate = persistedMessages[i];
      if (candidate && candidate.role === 'user') {
        return candidate.content;
      }
    }
    return null;
  };

  return (
    <Screen
      offlineBanner={isOffline}
      offlineMessage={t('offlineBanner')}
      testID="chat-screen"
      header={
        <AppHeader
          title={spaceData ? isolateBidi(spaceData.space.name) : t('header.title')}
          subtitle={t('header.title')}
          onBack={() => router.back()}
          backLabel={t('header.backA11y')}
          trailing={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
              <IconButton
                icon={History}
                variant="subtle"
                accessibilityLabel={t('header.historyA11y')}
                onPress={() => setHistoryOpen(true)}
                testID="open-history-button"
              />
              {!isArchived ? (
                <Button
                  variant="secondary"
                  size="sm"
                  leadingIcon={MessageSquarePlus}
                  label={t('header.newChat')}
                  disabled={isOffline || isCreatingConv || isStreamingActive}
                  onPress={() => void handleNewChat()}
                  testID="new-chat-button"
                />
              ) : null}
            </View>
          }
        />
      }
    >
      <View style={[styles.root, { gap: spacing.sm }]}>
        {/* Space-level Notes | Chat switcher */}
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
              {t('tabs.notes')}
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
            style={[styles.tabItem, { borderRadius: radius.sm }]}
            testID="space-tab-search"
          >
            <AppText variant="label" color="inkSecondary">
              {t('tabs.search')}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: true }}
            style={[
              styles.tabItem,
              { backgroundColor: colors.accentPrimary, borderRadius: radius.sm },
            ]}
            testID="space-tab-chat"
          >
            <AppText variant="label" color="accentOnPrimary">
              {t('tabs.chat')}
            </AppText>
          </Pressable>
        </View>

        {/* Lightweight conversation switcher */}
        {convListData && convListData.items.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: spacing.xs, paddingVertical: spacing.xxs }}
            style={styles.convSwitcher}
          >
            {convListData.items.map((conv) => {
              const active = conv.id === activeConversationId;
              return (
                <Pressable
                  key={conv.id}
                  accessibilityRole="button"
                  onPress={() => {
                    if (conv.id !== activeConversationId && !isStreamingActive) {
                      dispatch(resetChatStreamState());
                      setActiveConversationId(conv.id);
                    }
                  }}
                  style={[
                    styles.convPill,
                    {
                      backgroundColor: active ? colors.accentSoft : colors.bgSurface,
                      borderColor: active ? colors.accentPrimary : colors.borderHairline,
                      borderRadius: radius.full,
                      paddingHorizontal: spacing.ms,
                    },
                  ]}
                  testID={`conversation-pill-${conv.id}`}
                >
                  <AppText
                    variant="caption"
                    color={active ? 'accentPrimary' : 'inkSecondary'}
                    numberOfLines={1}
                    style={{ maxWidth: 180 }}
                  >
                    {isolateBidi(conv.title)}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {isArchived ? (
          <AppText variant="subhead" color="statusWarning" testID="chat-archived-notice">
            {t('archivedNotice')}
          </AppText>
        ) : null}

        {/* Main transcript area */}
        <ScrollView
          ref={scrollRef}
          style={styles.transcript}
          contentContainerStyle={{ gap: spacing.ms, paddingBottom: spacing.md }}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
          testID="chat-transcript"
        >
          {isLoadingConvs || isLoadingMessages ? (
            <StateView mode="loading" testID="chat-loading-state" />
          ) : isConvError ? (
            <StateView
              mode="error"
              onAction={() => void refetchConvs()}
              testID="chat-error-state"
            />
          ) : indexedDocumentCount === 0 && persistedMessages.length === 0 ? (
            <StateView
              mode="empty"
              title={t('empty.noIndexedTitle')}
              description={t('empty.noIndexedDescription')}
              actionLabel={t('empty.goToNotes')}
              onAction={() =>
                router.replace({
                  pathname: '/(app)/spaces/[spaceId]',
                  params: { spaceId },
                })
              }
              testID="chat-no-indexed-empty-state"
            />
          ) : persistedMessages.length === 0 && !showLiveBubble ? (
            <StateView
              mode="empty"
              title={t('empty.readyTitle')}
              description={t('empty.readyDescription')}
              testID="chat-ready-empty-state"
            />
          ) : (
            <>
              {messagesNextCursor ? (
                <Button
                  variant="secondary"
                  size="sm"
                  fullWidth
                  label={t('history.loadOlderMessages')}
                  loading={isLoadingOlderMessages}
                  disabled={isOffline}
                  onPress={() => void handleLoadOlderMessages()}
                  testID="chat-load-older-messages-button"
                />
              ) : null}
              {persistedMessages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <View
                    key={msg.id}
                    style={[styles.messageRow, { alignItems: isUser ? 'flex-end' : 'flex-start' }]}
                    testID={`chat-message-${msg.role}-${msg.id}`}
                  >
                    <Surface
                      variant={isUser ? 'elevated' : 'card'}
                      padding="md"
                      style={[
                        styles.bubble,
                        isUser
                          ? {
                              backgroundColor: colors.accentSoft,
                              borderColor: colors.accentPrimary,
                            }
                          : undefined,
                      ]}
                    >
                      <View style={{ gap: spacing.sm }}>
                        {isUser ? (
                          <AppText variant="body" color="inkPrimary">
                            {msg.content}
                          </AppText>
                        ) : (
                          <InlineCitedText
                            content={msg.content}
                            citations={msg.citations}
                            onPressCitation={setSelectedCitation}
                          />
                        )}

                        {!isUser && msg.groundingStatus === 'insufficient_evidence' ? (
                          <AppText variant="caption" color="statusWarning">
                            {t('status.insufficientEvidence')}
                          </AppText>
                        ) : null}

                        {!isUser && msg.status === 'cancelled' ? (
                          <AppText variant="caption" color="inkSecondary">
                            {t('status.cancelled')}
                          </AppText>
                        ) : null}

                        {!isUser && msg.status === 'failed' ? (
                          <View style={{ gap: spacing.xs }}>
                            <AppText variant="caption" color="statusDanger">
                              {msg.failureCode
                                ? t(`errors.${msg.failureCode}`, {
                                    defaultValue: t('errors.INTERNAL_ERROR'),
                                  })
                                : t('errors.INTERNAL_ERROR')}
                            </AppText>
                            {msg.retryable && !isArchived && !isOffline ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                leadingIcon={RefreshCw}
                                label={t('status.retry')}
                                onPress={() => {
                                  const prompt = findPrecedingUserPrompt(msg);
                                  if (prompt) {
                                    void startQuestionStream(prompt, activeConversationId);
                                  }
                                }}
                                testID={`retry-message-${msg.id}`}
                              />
                            ) : null}
                          </View>
                        ) : null}

                        {!isUser && msg.citations.length > 0 ? (
                          <View style={{ gap: spacing.xs }} testID={`citations-list-${msg.id}`}>
                            {msg.citations.map((cit) => (
                              <CitationChip
                                key={cit.id}
                                indexLabel={`[${formatNumber(cit.rank)}]`}
                                documentTitle={cit.documentTitle}
                                pageNumber={cit.pageNumber}
                                pageEnd={cit.pageEnd}
                                onPress={() => setSelectedCitation(cit)}
                                testID={`citation-chip-${cit.rank}`}
                              />
                            ))}
                          </View>
                        ) : null}

                        {!isUser && msg.status === 'completed' && !isOffline ? (
                          <View style={{ alignItems: 'flex-start' }}>
                            <Button
                              variant="ghost"
                              size="sm"
                              leadingIcon={Bookmark}
                              label={t('citation.saveAnswer')}
                              onPress={() => {
                                const activeConv = accumulatedConvs.find(
                                  (c) => c.id === activeConversationId,
                                );
                                setBookmarkTarget({
                                  kind: 'message',
                                  id: msg.id,
                                  title: activeConv?.title ?? t('header.title'),
                                });
                              }}
                              testID={`save-answer-${msg.id}`}
                            />
                          </View>
                        ) : null}
                      </View>
                    </Surface>
                  </View>
                );
              })}

              {/* Live streaming bubble */}
              {showLiveBubble ? (
                <View style={{ gap: spacing.sm }}>
                  {stream.pendingUserText ? (
                    <View style={[styles.messageRow, { alignItems: 'flex-end' }]}>
                      <Surface
                        variant="elevated"
                        padding="md"
                        style={[
                          styles.bubble,
                          { backgroundColor: colors.accentSoft, borderColor: colors.accentPrimary },
                        ]}
                      >
                        <AppText variant="body" color="inkPrimary">
                          {stream.pendingUserText}
                        </AppText>
                      </Surface>
                    </View>
                  ) : null}

                  <View style={[styles.messageRow, { alignItems: 'flex-start' }]}>
                    <Surface
                      variant="card"
                      padding="md"
                      style={styles.bubble}
                      testID="live-streaming-bubble"
                    >
                      <View style={{ gap: spacing.sm }}>
                        {stream.streamedText.length > 0 ? (
                          <InlineCitedText
                            content={stream.streamedText}
                            citations={stream.citations}
                            onPressCitation={setSelectedCitation}
                            testID="live-streaming-text"
                          />
                        ) : null}

                        {stream.status === 'connecting' ? (
                          <AppText variant="caption" color="inkSecondary">
                            {t('status.connecting')}
                          </AppText>
                        ) : stream.status === 'reconnecting' ? (
                          <AppText variant="caption" color="statusWarning">
                            {t('status.reconnecting', {
                              attempt: formatNumber(stream.reconnectAttempt),
                            })}
                          </AppText>
                        ) : stream.status === 'cancelling' ? (
                          <AppText variant="caption" color="inkSecondary">
                            {t('status.cancelling')}
                          </AppText>
                        ) : stream.status === 'streaming' ? (
                          <AppText variant="caption" color="inkSecondary">
                            {t('status.streaming')}
                          </AppText>
                        ) : null}

                        {stream.status === 'failed' ? (
                          <View style={{ gap: spacing.xs }}>
                            <AppText variant="caption" color="statusDanger">
                              {stream.errorCode
                                ? t(`errors.${stream.errorCode}`, {
                                    defaultValue: stream.errorMessage ?? t('errors.INTERNAL_ERROR'),
                                  })
                                : (stream.errorMessage ?? t('errors.INTERNAL_ERROR'))}
                            </AppText>
                            {stream.retryable && stream.pendingUserText ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                leadingIcon={RefreshCw}
                                label={t('status.retry')}
                                onPress={() =>
                                  void startQuestionStream(
                                    stream.pendingUserText!,
                                    activeConversationId,
                                  )
                                }
                                testID="retry-live-stream-button"
                              />
                            ) : null}
                          </View>
                        ) : null}

                        {stream.citations.length > 0 ? (
                          <View style={{ gap: spacing.xs }}>
                            {stream.citations.map((cit) => (
                              <CitationChip
                                key={cit.id}
                                indexLabel={`[${formatNumber(cit.rank)}]`}
                                documentTitle={cit.documentTitle}
                                pageNumber={cit.pageNumber}
                                pageEnd={cit.pageEnd}
                                onPress={() => setSelectedCitation(cit)}
                                testID={`live-citation-chip-${cit.rank}`}
                              />
                            ))}
                          </View>
                        ) : null}
                      </View>
                    </Surface>
                  </View>
                </View>
              ) : null}
            </>
          )}
        </ScrollView>

        {/* Composer hidden in archived spaces */}
        {!isArchived ? (
          <View
            style={[
              styles.composerRow,
              {
                borderTopColor: colors.borderHairline,
                paddingTop: spacing.sm,
                gap: spacing.sm,
              },
            ]}
          >
            <View style={styles.inputWrapper}>
              <TextField
                label={t('composer.placeholder')}
                value={draft}
                onChangeText={handleDraftChange}
                placeholder={t('composer.placeholder')}
                multiline
                maxLength={RAG_CONFIG.maxQuestionChars}
                editable={!isOffline && !isStreamingActive && indexedDocumentCount > 0}
                testID="chat-composer-input"
              />
            </View>
            {isStreamingActive ? (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={Square}
                label={t('composer.stop')}
                accessibilityLabel={t('composer.stopA11y')}
                onPress={() => void handleStop()}
                testID="chat-stop-button"
              />
            ) : (
              <IconButton
                icon={Send}
                accessibilityLabel={t('composer.sendA11y')}
                disabled={isOffline || indexedDocumentCount === 0 || draft.trim().length === 0}
                onPress={() => void startQuestionStream(draft, activeConversationId)}
                testID="chat-send-button"
              />
            )}
          </View>
        ) : null}
      </View>

      <CitationInspectorSheet
        citation={selectedCitation}
        onDismiss={() => setSelectedCitation(null)}
        onSaveBookmark={
          isOffline
            ? undefined
            : (cit) =>
                setBookmarkTarget({
                  kind: 'chunk',
                  id: cit.chunkId,
                  title: cit.sectionPath
                    ? `${cit.documentTitle} · ${cit.sectionPath}`
                    : cit.documentTitle,
                })
        }
        onOpenNote={(documentId) =>
          router.push({
            pathname: '/(app)/spaces/[spaceId]/documents/[documentId]',
            params: { spaceId, documentId },
          })
        }
      />

      <ConversationHistorySheet
        isPresented={historyOpen}
        conversations={accumulatedConvs}
        activeConversationId={activeConversationId}
        hasMore={convsNextCursor !== null}
        isLoadingMore={isLoadingMoreConvs}
        isOffline={isOffline}
        isArchived={isArchived}
        isStreamingActive={isStreamingActive}
        onDismiss={() => setHistoryOpen(false)}
        onSelectConversation={(convId) => {
          if (convId !== activeConversationId && !isStreamingActive) {
            dispatch(resetChatStreamState());
            setActiveConversationId(convId);
          }
        }}
        onCreateNew={() => void handleNewChat()}
        onLoadMore={() => void handleLoadMoreConversations()}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
      />

      <SaveBookmarkSheet
        isPresented={bookmarkTarget !== null}
        mode="create"
        initialTitle={bookmarkTarget?.title ?? ''}
        isSubmitting={isSavingBookmark}
        onDismiss={() => setBookmarkTarget(null)}
        onSubmit={(values) => void handleSubmitBookmark(values)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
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
  convSwitcher: {
    flexGrow: 0,
  },
  convPill: {
    minHeight: 36,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  transcript: {
    flex: 1,
  },
  messageRow: {
    width: '100%',
  },
  bubble: {
    maxWidth: '92%',
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  inputWrapper: {
    flex: 1,
  },
});
