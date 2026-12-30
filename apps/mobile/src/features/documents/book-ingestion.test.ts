import { describe, expect, it } from 'vitest';
import {
  clearStoredPushToken,
  consumePendingBookDeepLink,
  extractBookTargetFromNotificationData,
  parseBookDeepLink,
  readStoredPushToken,
  setActiveBookRoute,
  shouldSuppressForegroundBookAlert,
  stashPendingBookDeepLink,
  writeStoredPushToken,
} from '@/core/notifications/book-notifications-state';
import type { KvStoreAdapter } from '@/core/storage/preferences-store';
import { formatFromFilename, trimFilenamePreservingExtension } from './book-upload-helpers';

function createMemoryKv(): KvStoreAdapter {
  const map = new Map<string, string>();
  return {
    getItemSync: (key) => map.get(key) ?? null,
    setItemSync: (key, value) => {
      map.set(key, value);
    },
    removeItemSync: (key) => {
      map.delete(key);
    },
    getAllKeysSync: () => Array.from(map.keys()),
  };
}

describe('Feature 8 mobile book upload & push notification helpers (Spec 0007 AC-7, AC-8)', () => {
  it('detects supported PDF, EPUB, MD, and TXT formats and trims long filenames preserving extension', () => {
    expect(formatFromFilename('book.PDF')).toBe('pdf');
    expect(formatFromFilename('مقدمة ابن خلدون.epub')).toBe('epub');
    expect(formatFromFilename('notes.md')).toBe('md');
    expect(formatFromFilename('draft.txt')).toBe('txt');
    expect(formatFromFilename('report.docx')).toBeNull();

    const longName = `${'a'.repeat(200)}.epub`;
    const trimmed = trimFilenamePreservingExtension(longName, 'epub');
    expect(trimmed.length).toBeLessThanOrEqual(160);
    expect(trimmed.endsWith('.epub')).toBe(true);
  });

  it('persists and clears Expo push tokens in KV storage', () => {
    const kv = createMemoryKv();
    expect(readStoredPushToken(kv)).toBeNull();
    writeStoredPushToken('ExponentPushToken[abc123456789]', kv);
    expect(readStoredPushToken(kv)).toBe('ExponentPushToken[abc123456789]');
    clearStoredPushToken(kv);
    expect(readStoredPushToken(kv)).toBeNull();
  });

  it('parses book deep links, stashes pending targets across sign-in, and suppresses foreground alerts for active book', () => {
    const spaceId = '01950000-0000-7000-8000-000000000001';
    const documentId = '01950000-0000-7000-8000-000000000002';
    const url = `ai-companion://spaces/${spaceId}/documents/${documentId}`;

    expect(parseBookDeepLink(url)).toEqual({ spaceId, documentId });
    expect(parseBookDeepLink('https://evil.example/spaces/1/documents/2')).toBeNull();
    expect(extractBookTargetFromNotificationData({ url })).toEqual({ spaceId, documentId });

    stashPendingBookDeepLink({ spaceId, documentId });
    expect(consumePendingBookDeepLink()).toEqual({ spaceId, documentId });
    expect(consumePendingBookDeepLink()).toBeNull();

    setActiveBookRoute({ spaceId, documentId });
    expect(shouldSuppressForegroundBookAlert({ url })).toBe(true);
    expect(
      shouldSuppressForegroundBookAlert({
        url: `ai-companion://spaces/${spaceId}/documents/01950000-0000-7000-8000-000000000099`,
      }),
    ).toBe(false);
    setActiveBookRoute(null);
    expect(shouldSuppressForegroundBookAlert({ url })).toBe(false);
  });
});
