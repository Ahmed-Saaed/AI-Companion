import { describe, expect, it } from 'vitest';
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import type { KvStoreAdapter } from '@/core/storage/preferences-store';
import enSaved from '@/core/i18n/locales/en/saved.json';
import arSaved from '@/core/i18n/locales/ar/saved.json';
import {
  clearAllChatDrafts,
  clearChatDraft,
  readChatDraft,
  writeChatDraft,
} from '@/features/chat/chat-draft';

function createMemoryKv(): KvStoreAdapter & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItemSync: (key: string) => map.get(key) ?? null,
    setItemSync: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItemSync: (key: string) => {
      map.delete(key);
    },
    getAllKeysSync: () => Array.from(map.keys()),
  };
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys.sort();
}

describe('Feature 9: per-conversation drafts, LRU eviction, and bilingual saved keys', () => {
  it('isolates drafts per (userId, spaceId, conversationId) and clears cleanly on sign out', () => {
    const kv = createMemoryKv();
    writeChatDraft('u1', 'space-1', 'Question in thread A', 'conv-a', kv);
    writeChatDraft('u1', 'space-1', 'سؤال في المحادثة ب', 'conv-b', kv);
    writeChatDraft('u1', 'space-1', 'New thread draft', null, kv);

    expect(readChatDraft('u1', 'space-1', 'conv-a', kv)).toBe('Question in thread A');
    expect(readChatDraft('u1', 'space-1', 'conv-b', kv)).toBe('سؤال في المحادثة ب');
    expect(readChatDraft('u1', 'space-1', null, kv)).toBe('New thread draft');

    clearChatDraft('u1', 'space-1', 'conv-a', kv);
    expect(readChatDraft('u1', 'space-1', 'conv-a', kv)).toBe('');
    expect(readChatDraft('u1', 'space-1', 'conv-b', kv)).toBe('سؤال في المحادثة ب');

    clearAllChatDrafts(kv);
    expect(readChatDraft('u1', 'space-1', 'conv-b', kv)).toBe('');
    expect(readChatDraft('u1', 'space-1', null, kv)).toBe('');
  });

  it('evicts the oldest local draft once SYSTEM_LIMITS.maxLocalChatDrafts is exceeded', () => {
    const kv = createMemoryKv();
    const total = SYSTEM_LIMITS.maxLocalChatDrafts + 3;
    for (let i = 0; i < total; i += 1) {
      writeChatDraft('u1', 'space-1', `Draft ${i}`, `conv-${i}`, kv);
    }

    // Oldest 3 should be evicted; newest should remain.
    expect(readChatDraft('u1', 'space-1', 'conv-0', kv)).toBe('');
    expect(readChatDraft('u1', 'space-1', 'conv-1', kv)).toBe('');
    expect(readChatDraft('u1', 'space-1', 'conv-2', kv)).toBe('');
    expect(readChatDraft('u1', 'space-1', `conv-${total - 1}`, kv)).toBe(`Draft ${total - 1}`);
  });

  it('keeps English and Arabic saved.json translation keys in strict parity', () => {
    expect(collectLeafKeys(arSaved)).toEqual(collectLeafKeys(enSaved));
  });
});
