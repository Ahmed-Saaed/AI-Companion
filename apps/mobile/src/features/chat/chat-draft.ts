/**
 * WHY CHAT DRAFTS ARE SCOPED TO (userId, spaceId) AND WIPED ON SIGN OUT / 401:
 * Unsent questions are private user text. Scoping each draft key to `chat:draft:${userId}:${spaceId}`
 * prevents cross-account leakage on shared devices, and prefix-clearing `chat:draft:` inside
 * performLocalSessionWipe() guarantees unsent drafts never outlive an authenticated session.
 */
import {
  clearKvPrefixSync,
  getDefaultKvStoreAdapter,
  type KvStoreAdapter,
} from '@/core/storage/preferences-store';

export const CHAT_DRAFT_PREFIX = 'chat:draft:';

export function buildChatDraftKey(userId: string, spaceId: string): string {
  return `${CHAT_DRAFT_PREFIX}${userId}:${spaceId}`;
}

export function readChatDraft(
  userId: string | undefined,
  spaceId: string | undefined,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): string {
  if (!userId || !spaceId) {
    return '';
  }
  try {
    return kvAdapter.getItemSync(buildChatDraftKey(userId, spaceId)) ?? '';
  } catch {
    return '';
  }
}

export function writeChatDraft(
  userId: string | undefined,
  spaceId: string | undefined,
  text: string,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  if (!userId || !spaceId) {
    return;
  }
  const key = buildChatDraftKey(userId, spaceId);
  try {
    if (text.length === 0) {
      kvAdapter.removeItemSync?.(key);
    } else {
      kvAdapter.setItemSync(key, text);
    }
  } catch {
    // Non-fatal if local kv-store is unavailable.
  }
}

export function clearChatDraft(
  userId: string | undefined,
  spaceId: string | undefined,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  if (!userId || !spaceId) {
    return;
  }
  try {
    kvAdapter.removeItemSync?.(buildChatDraftKey(userId, spaceId));
  } catch {
    // Non-fatal.
  }
}

export function clearAllChatDrafts(kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter()): void {
  clearKvPrefixSync(CHAT_DRAFT_PREFIX, kvAdapter);
}
