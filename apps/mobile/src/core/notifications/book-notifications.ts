/**
 * WHY CONTEXTUAL PUSH REGISTRATION, ACTIVE-ROUTE SUPPRESSION, AND DEEP-LINK STASHING:
 * 1. Requesting OS notification permission right after the user starts their first PDF/EPUB
 *    upload (never on cold launch) maximizes opt-in clarity and respects platform guidelines.
 * 2. Storing only the active Expo push token in expo-sqlite/kv-store lets Account Settings
 *    unregister it best-effort BEFORE voluntary Sign Out and lets AuthSessionGate silently
 *    reclaim it on sign-in when OS permission is already granted (closing the offline shared
 *    device window).
 * 3. Stashing a cold-launch notification URL in memory ensures tapping a book alert while
 *    signed out opens directly to that book after sign-in.
 */
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import type { PushPlatform } from '@ai-companion/shared';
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

export async function ensureAndroidBookChannel(): Promise<void> {
  if (Platform.OS !== 'android') {
    return;
  }
  try {
    await Notifications.setNotificationChannelAsync(ANDROID_BOOK_CHANNEL_ID, {
      name: 'Book processing alerts',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  } catch {
    // Ignore on unsupported runtimes.
  }
}

function getPushPlatform(): PushPlatform | null {
  if (Platform.OS === 'android' || Platform.OS === 'ios') {
    return Platform.OS;
  }
  return null;
}

function getEasProjectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId;
}

export type PushTokenAcquisitionResult =
  | { readonly status: 'granted'; readonly token: string; readonly platform: PushPlatform }
  | { readonly status: 'denied' }
  | { readonly status: 'unavailable' };

/**
 * Requests OS push permission (creating the Android channel first) and returns an Expo push token.
 */
export async function requestAndGetExpoPushToken(): Promise<PushTokenAcquisitionResult> {
  const platform = getPushPlatform();
  if (!platform) {
    return { status: 'unavailable' };
  }
  try {
    await ensureAndroidBookChannel();
    const existing = await Notifications.getPermissionsAsync();
    let finalStatus = existing.status;
    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }
    if (finalStatus !== 'granted') {
      return { status: 'denied' };
    }
    const projectId = getEasProjectId();
    const tokenResponse = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    writeStoredPushToken(tokenResponse.data);
    return { status: 'granted', token: tokenResponse.data, platform };
  } catch {
    return { status: 'unavailable' };
  }
}

/**
 * Silently checks whether OS permission is already granted (never prompting) and returns the
 * current Expo push token so sign-in can reclaim shared-device ownership.
 */
export async function getExistingExpoPushTokenIfGranted(): Promise<{
  readonly token: string;
  readonly platform: PushPlatform;
} | null> {
  const platform = getPushPlatform();
  if (!platform) {
    return null;
  }
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') {
      return null;
    }
    await ensureAndroidBookChannel();
    const projectId = getEasProjectId();
    const tokenResponse = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    writeStoredPushToken(tokenResponse.data);
    return { token: tokenResponse.data, platform };
  } catch {
    return null;
  }
}
