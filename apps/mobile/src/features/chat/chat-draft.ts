/**
 * WHY LOCAL CACHE & DRAFT PERSISTENCE RULES SPLIT DRAFTS FROM SERVER HISTORY:
 * 1. Unsent drafts persist synchronously in `expo-sqlite/kv-store` keyed by
 *    `chat:draft:${userId}:${spaceId}:${conversationId ?? 'new'}` so switching between
 *    threads or backgrounding/restarting the app never loses half-typed questions.
 * 2. A bounded LRU index (`chat:draft:__index__`, max `SYSTEM_LIMITS.maxLocalChatDrafts` = 50)
 *    evicts the oldest draft keys so local storage cannot grow unbounded across months of use.
 * 3. Conversation history and saved bookmarks are intentionally NEVER written to
 *    `expo-sqlite/kv-store`; they stay strictly in RTK Query memory so `performLocalSessionWipe()`
 *    and `clearAllChatDrafts()` clear every trace of private text on Sign Out, `401`, or
 *    `403 ACCOUNT_DELETING`.
 */
import { SYSTEM_LIMITS } from '@ai-companion/shared';
import {
  clearKvPrefixSync,
  getDefaultKvStoreAdapter,
  type KvStoreAdapter,
} from '@/core/storage/preferences-store';

export const CHAT_DRAFT_PREFIX = 'chat:draft:';
const CHAT_DRAFT_INDEX_KEY = `${CHAT_DRAFT_PREFIX}__index__`;

export function buildChatDraftKey(
  userId: string,
  spaceId: string,
  conversationId?: string | null,
): string {
  const scope = conversationId && conversationId.length > 0 ? conversationId : 'new';
  return `${CHAT_DRAFT_PREFIX}${userId}:${spaceId}:${scope}`;
}

function buildLegacyChatDraftKey(userId: string, spaceId: string): string {
  return `${CHAT_DRAFT_PREFIX}${userId}:${spaceId}`;
}

function readDraftIndex(kvAdapter: KvStoreAdapter): string[] {
  try {
    const raw = kvAdapter.getItemSync(CHAT_DRAFT_INDEX_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeDraftIndex(keys: readonly string[], kvAdapter: KvStoreAdapter): void {
  try {
    if (keys.length === 0) {
      kvAdapter.removeItemSync?.(CHAT_DRAFT_INDEX_KEY);
    } else {
      kvAdapter.setItemSync(CHAT_DRAFT_INDEX_KEY, JSON.stringify(keys));
    }
  } catch {
    // Non-fatal if local kv-store is unavailable.
  }
}

function isKvStoreAdapter(value: unknown): value is KvStoreAdapter {
  return typeof value === 'object' && value !== null && 'getItemSync' in value;
}

export function readChatDraft(
  userId: string | undefined,
  spaceId: string | undefined,
  conversationIdOrKv?: string | null | KvStoreAdapter,
  kvAdapterArg?: KvStoreAdapter,
): string {
  const conversationId = isKvStoreAdapter(conversationIdOrKv) ? null : conversationIdOrKv;
  const kvAdapter = isKvStoreAdapter(conversationIdOrKv)
    ? conversationIdOrKv
    : (kvAdapterArg ?? getDefaultKvStoreAdapter());
  if (!userId || !spaceId) {
    return '';
  }
  try {
    const scoped = kvAdapter.getItemSync(buildChatDraftKey(userId, spaceId, conversationId));
    if (scoped !== null && scoped !== undefined) {
      return scoped;
    }
    // Backward-compatible fallback for drafts written before per-conversation keying.
    if (!conversationId) {
      return kvAdapter.getItemSync(buildLegacyChatDraftKey(userId, spaceId)) ?? '';
    }
    return '';
  } catch {
    return '';
  }
}

export function writeChatDraft(
  userId: string | undefined,
  spaceId: string | undefined,
  text: string,
  conversationIdOrKv?: string | null | KvStoreAdapter,
  kvAdapterArg?: KvStoreAdapter,
): void {
  const conversationId = isKvStoreAdapter(conversationIdOrKv) ? null : conversationIdOrKv;
  const kvAdapter = isKvStoreAdapter(conversationIdOrKv)
    ? conversationIdOrKv
    : (kvAdapterArg ?? getDefaultKvStoreAdapter());
  if (!userId || !spaceId) {
    return;
  }
  const key = buildChatDraftKey(userId, spaceId, conversationId);
  try {
    const existingIndex = readDraftIndex(kvAdapter).filter((k) => k !== key);
    if (text.length === 0) {
      kvAdapter.removeItemSync?.(key);
      if (!conversationId) {
        kvAdapter.removeItemSync?.(buildLegacyChatDraftKey(userId, spaceId));
      }
      writeDraftIndex(existingIndex, kvAdapter);
      return;
    }

    kvAdapter.setItemSync(key, text);
    const nextIndex = [...existingIndex, key];
    while (nextIndex.length > SYSTEM_LIMITS.maxLocalChatDrafts) {
      const oldestKey = nextIndex.shift();
      if (oldestKey) {
        kvAdapter.removeItemSync?.(oldestKey);
      }
    }
    writeDraftIndex(nextIndex, kvAdapter);
  } catch {
    // Non-fatal if local kv-store is unavailable.
  }
}

export function clearChatDraft(
  userId: string | undefined,
  spaceId: string | undefined,
  conversationIdOrKv?: string | null | KvStoreAdapter,
  kvAdapterArg?: KvStoreAdapter,
): void {
  const conversationId = isKvStoreAdapter(conversationIdOrKv) ? null : conversationIdOrKv;
  const kvAdapter = isKvStoreAdapter(conversationIdOrKv)
    ? conversationIdOrKv
    : (kvAdapterArg ?? getDefaultKvStoreAdapter());
  if (!userId || !spaceId) {
    return;
  }
  const key = buildChatDraftKey(userId, spaceId, conversationId);
  try {
    kvAdapter.removeItemSync?.(key);
    if (!conversationId) {
      kvAdapter.removeItemSync?.(buildLegacyChatDraftKey(userId, spaceId));
    }
    const nextIndex = readDraftIndex(kvAdapter).filter((k) => k !== key);
    writeDraftIndex(nextIndex, kvAdapter);
  } catch {
    // Non-fatal.
  }
}

export function clearAllChatDrafts(kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter()): void {
  clearKvPrefixSync(CHAT_DRAFT_PREFIX, kvAdapter);
}
