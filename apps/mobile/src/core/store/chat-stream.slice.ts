/**
 * WHY STREAMING STATE LIVES IN REDUX chatStreamSlice SEPARATE FROM RTK QUERY CACHE:
 * SSE token deltas arrive dozens of times per second. Accumulating live tokens, citations,
 * and 1-based sequence deduplication in a dedicated Redux slice keeps rendering smooth
 * without mutating RTK Query's persisted message cache on every chunk; once a terminal event
 * (`completed` | `failed` | `cancelled`) arrives, the screen invalidates RTK Query to sync
 * the authoritative PostgreSQL rows.
 */
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type {
  ChatFailureCode,
  GenerationStreamEvent,
  GroundingStatus,
  MessageCitationDto,
} from '@ai-companion/shared';

export type ChatStreamUiStatus =
  | 'idle'
  | 'connecting'
  | 'streaming'
  | 'reconnecting'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface ChatStreamState {
  readonly status: ChatStreamUiStatus;
  readonly conversationId: string | null;
  readonly generationId: string | null;
  readonly userMessageId: string | null;
  readonly assistantMessageId: string | null;
  readonly conversationTitle: string | null;
  readonly clientRequestId: string | null;
  readonly pendingUserText: string | null;
  readonly lastSequence: number;
  readonly streamedText: string;
  readonly citations: MessageCitationDto[];
  readonly groundingStatus: GroundingStatus | null;
  readonly errorCode: ChatFailureCode | null;
  readonly errorMessage: string | null;
  readonly retryable: boolean;
  readonly reconnectAttempt: number;
}

const initialState: ChatStreamState = {
  status: 'idle',
  conversationId: null,
  generationId: null,
  userMessageId: null,
  assistantMessageId: null,
  conversationTitle: null,
  clientRequestId: null,
  pendingUserText: null,
  lastSequence: 0,
  streamedText: '',
  citations: [],
  groundingStatus: null,
  errorCode: null,
  errorMessage: null,
  retryable: false,
  reconnectAttempt: 0,
};

export const chatStreamSlice = createSlice({
  name: 'chatStream',
  initialState,
  reducers: {
    startStreamAttempt(
      state,
      action: PayloadAction<{
        readonly conversationId: string;
        readonly clientRequestId: string;
        readonly userText: string;
      }>,
    ) {
      state.status = 'connecting';
      state.conversationId = action.payload.conversationId;
      state.generationId = null;
      state.userMessageId = null;
      state.assistantMessageId = null;
      state.conversationTitle = null;
      state.clientRequestId = action.payload.clientRequestId;
      state.pendingUserText = action.payload.userText;
      state.lastSequence = 0;
      state.streamedText = '';
      state.citations = [];
      state.groundingStatus = null;
      state.errorCode = null;
      state.errorMessage = null;
      state.retryable = false;
      state.reconnectAttempt = 0;
    },
    applyStreamEvent(state, action: PayloadAction<GenerationStreamEvent>) {
      const evt = action.payload;
      // Ignore duplicate or out-of-order replayed events cleanly via 1-based sequence cursor.
      if (evt.sequence <= state.lastSequence) {
        return;
      }
      state.lastSequence = evt.sequence;
      state.generationId = evt.generationId;
      state.reconnectAttempt = 0;

      switch (evt.type) {
        case 'accepted':
          state.status = 'streaming';
          state.conversationId = evt.data.conversationId;
          state.userMessageId = evt.data.userMessageId;
          state.assistantMessageId = evt.data.assistantMessageId;
          state.conversationTitle = evt.data.conversationTitle;
          break;
        case 'token':
          if (state.status !== 'cancelling') {
            state.status = 'streaming';
          }
          state.streamedText += evt.data.delta;
          break;
        case 'citation': {
          const exists = state.citations.some((c) => c.rank === evt.data.rank);
          if (!exists) {
            state.citations.push({
              id: evt.data.citationId,
              rank: evt.data.rank,
              documentId: evt.data.documentId,
              chunkId: evt.data.chunkId,
              documentTitle: evt.data.documentTitle,
              pageNumber: evt.data.pageNumber,
              pageEnd: evt.data.pageEnd,
              sectionPath: evt.data.sectionPath,
              excerpt: evt.data.excerpt,
              relevanceScore: evt.data.relevanceScore,
            });
            state.citations.sort((a, b) => a.rank - b.rank);
          }
          break;
        }
        case 'usage':
          break;
        case 'completed':
          state.status = 'completed';
          state.assistantMessageId = evt.data.assistantMessageId;
          state.groundingStatus = evt.data.groundingStatus;
          break;
        case 'failed':
          state.status = 'failed';
          state.assistantMessageId = evt.data.assistantMessageId;
          state.errorCode = evt.data.errorCode;
          state.errorMessage = evt.data.message;
          state.retryable = evt.data.retryable;
          break;
        case 'cancelled':
          state.status = 'cancelled';
          state.assistantMessageId = evt.data.assistantMessageId;
          break;
      }
    },
    setStreamReconnecting(state, action: PayloadAction<{ readonly attempt: number }>) {
      state.status = 'reconnecting';
      state.reconnectAttempt = action.payload.attempt;
    },
    setStreamCancelling(state) {
      state.status = 'cancelling';
    },
    setStreamTransportError(
      state,
      action: PayloadAction<{
        readonly errorCode: ChatFailureCode;
        readonly message: string;
        readonly retryable: boolean;
      }>,
    ) {
      state.status = 'failed';
      state.errorCode = action.payload.errorCode;
      state.errorMessage = action.payload.message;
      state.retryable = action.payload.retryable;
    },
    resetChatStreamState() {
      return initialState;
    },
  },
});

export const {
  startStreamAttempt,
  applyStreamEvent,
  setStreamReconnecting,
  setStreamCancelling,
  setStreamTransportError,
  resetChatStreamState,
} = chatStreamSlice.actions;
