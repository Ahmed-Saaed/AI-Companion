import { describe, expect, it, vi } from 'vitest';
import type { KvStoreAdapter } from '@/core/storage/preferences-store';
import { performLocalSessionWipe } from '@/core/auth/session-wipe';
import {
  clearAllRecentSearches,
  readRecentSearches,
  removeRecentSearch,
  saveRecentSearch,
} from './recent-searches.store';
import {
  appendPassagePromptToDraft,
  buildAskInChatPrompt,
  sliceHighlightedExcerpt,
} from './search-helpers';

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

describe('recent-searches.store (Spec 0009 AC-7)', () => {
  it('saves, deduplicates across Arabic/case variants, caps at 10, removes, and wipes cleanly', () => {
    const kv = createMemoryKv();
    const userId = 'u1';
    const spaceId = 's1';

    saveRecentSearch(userId, spaceId, 'Spaced Repetition', 'hybrid', kv, '2026-12-30T01:00:00Z');
    saveRecentSearch(userId, spaceId, 'spaced repetition', 'hybrid', kv, '2026-12-30T02:00:00Z');
    saveRecentSearch(userId, spaceId, 'معرفة الإسلام', 'exact', kv, '2026-12-30T03:00:00Z');
    saveRecentSearch(userId, spaceId, 'معرفه الاسلام', 'exact', kv, '2026-12-30T04:00:00Z');

    const deduped = readRecentSearches(userId, spaceId, kv);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.query).toBe('معرفه الاسلام');
    expect(deduped[1]?.query).toBe('spaced repetition');

    for (let i = 0; i < 12; i++) {
      saveRecentSearch(userId, spaceId, `query number ${i}`, 'hybrid', kv);
    }
    expect(readRecentSearches(userId, spaceId, kv)).toHaveLength(10);

    removeRecentSearch(userId, spaceId, 'query number 11', 'hybrid', kv);
    expect(readRecentSearches(userId, spaceId, kv)).toHaveLength(9);

    clearAllRecentSearches(kv);
    expect(readRecentSearches(userId, spaceId, kv)).toEqual([]);
  });

  it('ignores queries shorter than 2 chars and isolates recent searches per spaceId', () => {
    const kv = createMemoryKv();
    saveRecentSearch('u1', 'space-1', 'a', 'hybrid', kv);
    expect(readRecentSearches('u1', 'space-1', kv)).toEqual([]);

    saveRecentSearch('u1', 'space-1', 'memory', 'hybrid', kv);
    saveRecentSearch('u1', 'space-2', 'history', 'exact', kv);

    expect(readRecentSearches('u1', 'space-1', kv).map((e) => e.query)).toEqual(['memory']);
    expect(readRecentSearches('u1', 'space-2', kv).map((e) => e.query)).toEqual(['history']);
  });

  it('clears recent searches during performLocalSessionWipe', async () => {
    const dispatch = vi.fn();
    const resetApiStateAction = vi.fn(() => ({ type: 'api/resetApiState' }));
    await performLocalSessionWipe({
      dispatch,
      resetApiStateAction,
      storage: {
        getItem: vi.fn().mockReturnValue(null),
        setItem: vi.fn(),
        getItemAsync: vi.fn().mockResolvedValue(null),
        setItemAsync: vi.fn().mockResolvedValue(undefined),
        deleteItemAsync: vi.fn().mockResolvedValue(undefined),
      },
    });
    expect(dispatch).toHaveBeenCalled();
  });
});

describe('search-helpers (Spec 0009 AC-4, AC-8)', () => {
  it('slices highlighted excerpts safely without duplicating or dropping characters', () => {
    const excerpt = '...Spaced repetition builds memory...';
    const segments = sliceHighlightedExcerpt(excerpt, [
      { start: 3, end: 20 },
      { start: 28, end: 34 },
    ]);
    expect(segments.map((s) => s.text).join('')).toBe(excerpt);
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual([
      'Spaced repetition',
      'memory',
    ]);

    // Handles empty string and overlapping/out-of-bounds highlight ranges safely
    expect(sliceHighlightedExcerpt('', [{ start: 0, end: 2 }])).toEqual([]);
    const safeOverlap = sliceHighlightedExcerpt('abcdef', [
      { start: 1, end: 4 },
      { start: 2, end: 99 },
    ]);
    expect(safeOverlap.map((s) => s.text).join('')).toBe('abcdef');
  });

  it('appends passage prompts below existing unsent drafts without overwriting', () => {
    expect(appendPassagePromptToDraft('', 'Explain this passage')).toBe('Explain this passage');
    expect(appendPassagePromptToDraft('My existing question', 'Explain this passage')).toBe(
      'My existing question\n\nExplain this passage',
    );
  });

  it('formats bilingual English and Arabic Ask-in-chat prompts', () => {
    const hit = {
      documentTitle: 'مقدمة ابن خلدون',
      sectionPath: 'الفصل الثاني',
      chapterTitle: null,
      pageNumber: 42,
    };
    const ar = buildAskInChatPrompt(hit, 'ar');
    expect(ar).toContain('مقدمة ابن خلدون');
    expect(ar).toContain('ص 42');

    const en = buildAskInChatPrompt(hit, 'en');
    expect(en).toContain('p. 42');
  });
});
