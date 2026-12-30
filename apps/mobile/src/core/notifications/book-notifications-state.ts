/**
 * Pure push notification token state, deep-link parsing, and foreground suppression helpers.
 * Kept free of react-native / expo-notifications imports so Node Vitest tests run directly.
 */
import { getDefaultKvStoreAdapter, type KvStoreAdapter } from '@/core/storage/preferences-store';

export const PUSH_TOKEN_KV_KEY = 'push.expoToken';
export const ANDROID_BOOK_CHANNEL_ID = 'book-ingestion';

export interface BookDeepLinkTarget {
  readonly spaceId: string;
  readonly documentId: string;
}

let activeBookRoute: BookDeepLinkTarget | null = null;
let pendingBookDeepLink: BookDeepLinkTarget | null = null;

export function setActiveBookRoute(target: BookDeepLinkTarget | null): void {
  activeBookRoute = target;
}

export function getActiveBookRoute(): BookDeepLinkTarget | null {
  return activeBookRoute;
}

export function stashPendingBookDeepLink(target: BookDeepLinkTarget | null): void {
  pendingBookDeepLink = target;
}

export function consumePendingBookDeepLink(): BookDeepLinkTarget | null {
  const next = pendingBookDeepLink;
  pendingBookDeepLink = null;
  return next;
}

export function readStoredPushToken(
  kv: KvStoreAdapter = getDefaultKvStoreAdapter(),
): string | null {
  try {
    const val = kv.getItemSync(PUSH_TOKEN_KV_KEY);
    return val && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function writeStoredPushToken(
  token: string,
  kv: KvStoreAdapter = getDefaultKvStoreAdapter(),
): void {
  try {
    kv.setItemSync(PUSH_TOKEN_KV_KEY, token);
  } catch {
    // Non-fatal outside native runtime.
  }
}

export function clearStoredPushToken(kv: KvStoreAdapter = getDefaultKvStoreAdapter()): void {
  try {
    kv.removeItemSync?.(PUSH_TOKEN_KV_KEY);
  } catch {
    // Non-fatal outside native runtime.
  }
}

export function parseBookDeepLink(rawUrl: unknown): BookDeepLinkTarget | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const match = /^[a-z0-9-]+:\/\/spaces\/([0-9a-f-]{36})\/documents\/([0-9a-f-]{36})$/i.exec(
    rawUrl.trim(),
  );
  if (!match || !match[1] || !match[2]) {
    return null;
  }
  return { spaceId: match[1], documentId: match[2] };
}

export function extractBookTargetFromNotificationData(
  data: Record<string, unknown> | undefined,
): BookDeepLinkTarget | null {
  if (!data) {
    return null;
  }
  const fromUrl = parseBookDeepLink(data['url']);
  if (fromUrl) {
    return fromUrl;
  }
  const spaceId = data['spaceId'];
  const documentId = data['documentId'];
  if (typeof spaceId === 'string' && typeof documentId === 'string') {
    return { spaceId, documentId };
  }
  return null;
}

export function shouldSuppressForegroundBookAlert(
  data: Record<string, unknown> | undefined,
): boolean {
  const target = extractBookTargetFromNotificationData(data);
  if (!target || !activeBookRoute) {
    return false;
  }
  return (
    target.spaceId === activeBookRoute.spaceId && target.documentId === activeBookRoute.documentId
  );
}
