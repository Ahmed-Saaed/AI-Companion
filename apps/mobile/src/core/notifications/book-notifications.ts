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
import { ANDROID_BOOK_CHANNEL_ID, writeStoredPushToken } from './book-notifications-state';

export * from './book-notifications-state';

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
