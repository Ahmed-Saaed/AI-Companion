/**
 * WHY QUICK NOTE DRAFTS ARE SCOPED PER (userId, spaceId) AND WIPED ON SESSION END:
 * An unsent note is private user text. Keying by both ids stops one account (or one space)
 * from ever seeing another's draft on a shared phone, and the wipe on Sign Out or 401 removes
 * every `draft:quick-note:*` key, not only the current user's, so nothing survives a session
 * change. Drafts live in the synchronous `expo-sqlite/kv-store` so they survive backgrounding
 * and app restarts without an async hydration flash.
 */
import { z } from 'zod';

export const QUICK_NOTE_DRAFT_PREFIX = 'draft:quick-note:';

export interface DraftKvAdapter {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
  removeItemSync(key: string): boolean | void;
  getAllKeysSync(): string[];
}

export interface QuickNoteDraft {
  readonly title: string;
  readonly content: string;
}

const draftSchema = z.object({ title: z.string(), content: z.string() });

function getDefaultAdapter(): DraftKvAdapter | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const kv = require('expo-sqlite/kv-store') as {
      default?: DraftKvAdapter;
      Storage?: DraftKvAdapter;
    };
    const store = kv.Storage ?? kv.default;
    return store && typeof store.getItemSync === 'function' ? store : null;
  } catch {
    return null;
  }
}

export function quickNoteDraftKey(userId: string, spaceId: string): string {
  return `${QUICK_NOTE_DRAFT_PREFIX}${userId}:${spaceId}`;
}

export function readQuickNoteDraft(
  userId: string,
  spaceId: string,
  adapter: DraftKvAdapter | null = getDefaultAdapter(),
): QuickNoteDraft | null {
  try {
    const raw = adapter?.getItemSync(quickNoteDraftKey(userId, spaceId));
    if (!raw) {
      return null;
    }
    const parsed = draftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function writeQuickNoteDraft(
  userId: string,
  spaceId: string,
  draft: QuickNoteDraft,
  adapter: DraftKvAdapter | null = getDefaultAdapter(),
): void {
  try {
    const key = quickNoteDraftKey(userId, spaceId);
    if (draft.title.length === 0 && draft.content.length === 0) {
      adapter?.removeItemSync(key);
      return;
    }
    adapter?.setItemSync(key, JSON.stringify(draft));
  } catch {
    // Non fatal: losing a draft write must never block typing.
  }
}

export function clearQuickNoteDraft(
  userId: string,
  spaceId: string,
  adapter: DraftKvAdapter | null = getDefaultAdapter(),
): void {
  try {
    adapter?.removeItemSync(quickNoteDraftKey(userId, spaceId));
  } catch {
    // Non fatal.
  }
}

export function clearAllQuickNoteDrafts(
  adapter: DraftKvAdapter | null = getDefaultAdapter(),
): void {
  try {
    for (const key of adapter?.getAllKeysSync() ?? []) {
      if (key.startsWith(QUICK_NOTE_DRAFT_PREFIX)) {
        adapter?.removeItemSync(key);
      }
    }
  } catch {
    // Non fatal: the session wipe must continue even if draft cleanup fails.
  }
}

/** UTF-8 byte length without Buffer (React Native has no Node Buffer). */
export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}
