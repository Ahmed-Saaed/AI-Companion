import { describe, expect, it, vi } from 'vitest';
import type { GenerationStreamEvent } from '@ai-companion/shared';
import type { KvStoreAdapter } from '@/core/storage/preferences-store';
import {
  applyStreamEvent,
  chatStreamSlice,
  resetChatStreamState,
  startStreamAttempt,
} from '@/core/store/chat-stream.slice';
import { clearAllChatDrafts, readChatDraft, writeChatDraft } from './chat-draft';
import { createSseEventParser, runChatStreamWithReconnect } from './chat-sse-client';
import { parseInlineCitationSegments } from './inline-citation-parser';

function createMemoryKv(): KvStoreAdapter {
  const map = new Map<string, string>();
  return {
    getItemSync: (k) => map.get(k) ?? null,
    setItemSync: (k, v) => {
      map.set(k, v);
    },
    removeItemSync: (k) => {
      map.delete(k);
    },
    getAllKeysSync: () => Array.from(map.keys()),
  };
}

function sseBodyFromEvents(events: readonly GenerationStreamEvent[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const payload = events
    .map((e) => `id: ${e.sequence}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join('');
  return new ReadableStream({
    start(controller) {
      // Split into tiny slices to test UTF-8 stream decoding + line buffering.
      const bytes = encoder.encode(payload);
      const mid = Math.floor(bytes.length / 2);
      controller.enqueue(bytes.slice(0, mid));
      controller.enqueue(bytes.slice(mid));
      controller.close();
    },
  });
}

describe('Feature 7: Mobile Chat State, Drafts, SSE Reconnect & Inline Citations (Spec 0006 AC-8)', () => {
  it('scopes chat drafts by (userId, spaceId) and wipes all drafts on session clear', () => {
    const kv = createMemoryKv();
    kv.setItemSync('ui.language', 'ar');

    writeChatDraft('u1', 's1', 'سؤال غير مرسل', kv);
    writeChatDraft('u2', 's1', 'Other user draft', kv);

    expect(readChatDraft('u1', 's1', kv)).toBe('سؤال غير مرسل');
    expect(readChatDraft('u2', 's1', kv)).toBe('Other user draft');

    clearAllChatDrafts(kv);
    expect(readChatDraft('u1', 's1', kv)).toBe('');
    expect(readChatDraft('u2', 's1', kv)).toBe('');
    expect(kv.getItemSync('ui.language')).toBe('ar');
  });

  it('deduplicates 1-based SSE sequence events and accumulates live citations in chatStreamSlice', () => {
    let state = chatStreamSlice.reducer(
      undefined,
      startStreamAttempt({
        conversationId: 'conv-1',
        clientRequestId: '550e8400-e29b-41d4-a716-446655440000',
        userText: 'What is asabiyyah?',
      }),
    );

    const accepted: GenerationStreamEvent = {
      eventId: 'e1',
      generationId: 'gen-1',
      sequence: 1,
      type: 'accepted',
      data: {
        conversationId: 'conv-1',
        userMessageId: 'u1',
        assistantMessageId: 'a1',
        conversationTitle: 'What is asabiyyah?',
        quotaMode: 'managed',
        provider: 'openai',
      },
    };
    const tok1: GenerationStreamEvent = {
      eventId: 'e2',
      generationId: 'gen-1',
      sequence: 2,
      type: 'token',
      data: { delta: 'Social cohesion [1].' },
    };
    const cit1: GenerationStreamEvent = {
      eventId: 'e3',
      generationId: 'gen-1',
      sequence: 3,
      type: 'citation',
      data: {
        citationId: '550e8400-e29b-41d4-a716-446655440001',
        rank: 1,
        documentId: '550e8400-e29b-41d4-a716-446655440002',
        chunkId: '550e8400-e29b-41d4-a716-446655440003',
        documentTitle: 'muqaddimah.md',
        pageNumber: null,
        pageEnd: null,
        sectionPath: 'Ch 2',
        excerpt: 'Social cohesion.',
        relevanceScore: 0.03,
      },
    };

    state = chatStreamSlice.reducer(state, applyStreamEvent(accepted));
    state = chatStreamSlice.reducer(state, applyStreamEvent(tok1));
    // Replaying duplicate sequence 2 must be ignored.
    state = chatStreamSlice.reducer(state, applyStreamEvent(tok1));
    state = chatStreamSlice.reducer(state, applyStreamEvent(cit1));

    expect(state.streamedText).toBe('Social cohesion [1].');
    expect(state.citations).toHaveLength(1);
    expect(state.lastSequence).toBe(3);

    state = chatStreamSlice.reducer(state, resetChatStreamState());
    expect(state.status).toBe('idle');
    expect(state.streamedText).toBe('');
  });

  it('reconnects via GET /generations/:id/events?afterSequence=N and handles 410 STREAM_EXPIRED', async () => {
    const acceptedEvt: GenerationStreamEvent = {
      eventId: 'e1',
      generationId: 'gen-9',
      sequence: 1,
      type: 'accepted',
      data: {
        conversationId: 'c1',
        userMessageId: 'u1',
        assistantMessageId: 'a1',
        conversationTitle: 'T',
        quotaMode: 'managed',
        provider: 'openai',
      },
    };

    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      call += 1;
      if (call === 1) {
        // Initial stream yields accepted (seq 1) and drops without terminal event.
        return new Response(sseBodyFromEvents([acceptedEvt]), { status: 200 });
      }
      expect(url).toContain('/generations/gen-9/events?afterSequence=1');
      return new Response(
        JSON.stringify({ code: 'STREAM_EXPIRED', message: 'Expired', requestId: 'r1' }),
        { status: 410, headers: { 'content-type': 'application/json' } },
      );
    });

    const received: GenerationStreamEvent[] = [];
    const onStreamExpired = vi.fn();
    const onReconnecting = vi.fn();

    await runChatStreamWithReconnect({
      spaceId: 's1',
      conversationId: 'c1',
      requestBody: {
        content: 'Hello',
        clientRequestId: '550e8400-e29b-41d4-a716-446655440000',
      },
      language: 'en',
      signal: new AbortController().signal,
      onEvent: (e) => received.push(e),
      onReconnecting,
      onStreamExpired,
      onAuthRevoked: vi.fn(),
      onTransportError: vi.fn(),
      fetchImpl: fetchMock,
      sleepImpl: async () => {},
      baseUrl: 'http://localhost:3000/v1',
      cookie: 'session=abc',
    });

    expect(received).toHaveLength(1);
    expect(onReconnecting).toHaveBeenCalledWith(1);
    expect(onStreamExpired).toHaveBeenCalledTimes(1);
  });

  it('triggers onAuthRevoked on HTTP 401 and parses inline citation segments cleanly', async () => {
    const onAuthRevoked = vi.fn(async () => {});
    await runChatStreamWithReconnect({
      spaceId: 's1',
      conversationId: 'c1',
      requestBody: {
        content: 'Hello',
        clientRequestId: '550e8400-e29b-41d4-a716-446655440000',
      },
      language: 'ar',
      signal: new AbortController().signal,
      onEvent: vi.fn(),
      onReconnecting: vi.fn(),
      onStreamExpired: vi.fn(),
      onAuthRevoked,
      onTransportError: vi.fn(),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ code: 'UNAUTHORIZED', message: 'Expired', requestId: 'r2' }),
          {
            status: 401,
          },
        ),
      baseUrl: 'http://localhost:3000/v1',
    });
    expect(onAuthRevoked).toHaveBeenCalledWith('sessionExpired');

    const segments = parseInlineCitationSegments('First [1, 2] and invalid [9].', new Set([1, 2]));
    expect(segments).toEqual([
      { type: 'text', value: 'First ' },
      { type: 'citation', value: '[1]', rank: 1 },
      { type: 'text', value: ' ' },
      { type: 'citation', value: '[2]', rank: 2 },
      { type: 'text', value: ' and invalid ' },
      { type: 'text', value: '[9]' },
      { type: 'text', value: '.' },
    ]);

    const parsed: GenerationStreamEvent[] = [];
    const parser = createSseEventParser((e) => parsed.push(e));
    parser.pushText(
      'data: {"eventId":"e1","generationId":"g1","sequence":1,"type":"token","data":{"delta":"مرحبا"}}\n',
    );
    parser.flush();
    expect(parsed).toHaveLength(1);
  });
});
