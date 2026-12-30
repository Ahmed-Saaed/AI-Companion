/**
 * WHY RECENT SEARCHES ARE SCOPED BY (userId, spaceId) AND WIPED ON SESSION END:
 * Recent search queries can reveal private book topics and study notes. Storing them
 * under `search:recent:${userId}:${spaceId}` (max 10 deduplicated entries) keeps history
 * isolated per space and lets `clearAllRecentSearches()` wipe every trace inside
 * `performLocalSessionWipe()` on Sign Out, HTTP 401, or 403 ACCOUNT_DELETING.
 */
import { normalizeArabicSearchText, SEARCH_CONFIG, type SearchMode } from '@ai-companion/shared';
import {
  clearKvPrefixSync,
  getDefaultKvStoreAdapter,
  type KvStoreAdapter,
} from '@/core/storage/preferences-store';

export const RECENT_SEARCHES_PREFIX = 'search:recent:';

export interface RecentSearchEntry {
  readonly query: string;
  readonly mode: SearchMode;
  readonly updatedAt: string;
}

export function buildRecentSearchesKey(userId: string, spaceId: string): string {
  return `${RECENT_SEARCHES_PREFIX}${userId}:${spaceId}`;
}

function canonicalSearchKey(query: string, mode: SearchMode): string {
  return `${mode}:${normalizeArabicSearchText(query).toLowerCase()}`;
}

export function readRecentSearches(
  userId: string | undefined,
  spaceId: string | undefined,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): RecentSearchEntry[] {
  if (!userId || !spaceId) {
    return [];
  }
  try {
    const raw = kvAdapter.getItemSync(buildRecentSearchesKey(userId, spaceId));
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((item): item is RecentSearchEntry => {
        if (typeof item !== 'object' || item === null) {
          return false;
        }
        const rec = item as Record<string, unknown>;
        return (
          typeof rec['query'] === 'string' &&
          rec['query'].trim().length >= SEARCH_CONFIG.minQueryLength &&
          (rec['mode'] === 'hybrid' || rec['mode'] === 'exact') &&
          typeof rec['updatedAt'] === 'string'
        );
      })
      .slice(0, SEARCH_CONFIG.recentSearchesMaxPerSpace);
  } catch {
    return [];
  }
}

export function saveRecentSearch(
  userId: string | undefined,
  spaceId: string | undefined,
  query: string,
  mode: SearchMode,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
  nowIso: string = new Date().toISOString(),
): RecentSearchEntry[] {
  const trimmed = query.trim();
  if (!userId || !spaceId || trimmed.length < SEARCH_CONFIG.minQueryLength) {
    return readRecentSearches(userId, spaceId, kvAdapter);
  }
  const targetCanonical = canonicalSearchKey(trimmed, mode);
  const existing = readRecentSearches(userId, spaceId, kvAdapter).filter(
    (entry) => canonicalSearchKey(entry.query, entry.mode) !== targetCanonical,
  );
  const next: RecentSearchEntry[] = [
    { query: trimmed, mode, updatedAt: nowIso },
    ...existing,
  ].slice(0, SEARCH_CONFIG.recentSearchesMaxPerSpace);

  try {
    kvAdapter.setItemSync(buildRecentSearchesKey(userId, spaceId), JSON.stringify(next));
  } catch {
    // Non-fatal if local kv-store is unavailable.
  }
  return next;
}

export function removeRecentSearch(
  userId: string | undefined,
  spaceId: string | undefined,
  query: string,
  mode: SearchMode,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): RecentSearchEntry[] {
  if (!userId || !spaceId) {
    return [];
  }
  const targetCanonical = canonicalSearchKey(query, mode);
  const next = readRecentSearches(userId, spaceId, kvAdapter).filter(
    (entry) => canonicalSearchKey(entry.query, entry.mode) !== targetCanonical,
  );
  try {
    const key = buildRecentSearchesKey(userId, spaceId);
    if (next.length === 0) {
      kvAdapter.removeItemSync?.(key);
    } else {
      kvAdapter.setItemSync(key, JSON.stringify(next));
    }
  } catch {
    // Non-fatal.
  }
  return next;
}

export function clearRecentSearchesForSpace(
  userId: string | undefined,
  spaceId: string | undefined,
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  if (!userId || !spaceId) {
    return;
  }
  try {
    kvAdapter.removeItemSync?.(buildRecentSearchesKey(userId, spaceId));
  } catch {
    // Non-fatal.
  }
}

export function clearAllRecentSearches(
  kvAdapter: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  clearKvPrefixSync(RECENT_SEARCHES_PREFIX, kvAdapter);
}
