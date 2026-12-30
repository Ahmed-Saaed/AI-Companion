/**
 * WHY AccountSettingsScreen DISTINGUISHES SIGN OUT FROM SIGN OUT ALL DEVICES:
 * 1. Single-device Sign Out calls authClient.signOut() and runs performLocalSessionWipe()
 *    inside a `finally` block so the user can always clear private data from this phone
 *    even when offline.
 * 2. Sign Out All Devices calls authClient.revokeSessions() and fails visibly if offline
 *    (so the user is never misled into thinking remote devices were revoked), running the
 *    intentional local wipe with no "session expired" banner only after HTTP 200.
 */
import React, { useEffect, useState } from 'react';
import { Alert, Linking, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LogOut, ShieldAlert } from 'lucide-react-native';
import { SYSTEM_LIMITS, type SupportedUiLanguage } from '@ai-companion/shared';
import { baseApi } from '@/core/api/base-api';
import { authClient } from '@/core/auth/auth-client';
import { performLocalSessionWipe } from '@/core/auth/session-wipe';
import { formatNumber, setAppLanguage } from '@/core/i18n';
import {
  clearStoredPushToken,
  readStoredPushToken,
  requestAndGetExpoPushToken,
} from '@/core/notifications/book-notifications';
import { writeThemeMode, type ThemeMode } from '@/core/storage/preferences-store';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { setThemeMode } from '@/core/store/ui-preferences.slice';
import { useTheme } from '@/core/theme';
import {
  useGetMeQuery,
  useRegisterPushTokenMutation,
  useUnregisterPushTokenMutation,
  useUpdateMeMutation,
} from '@/features/account/account.api';
import {
  AppHeader,
  AppText,
  Button,
  Divider,
  Screen,
  StateView,
  Surface,
  TextField,
} from '@/shared/ui';

function bytesToMegabytes(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

export function AccountSettingsScreen() {
  const { t } = useTranslation('spaces');
  const router = useRouter();
  const dispatch = useAppDispatch();
  const { colors, spacing, radius } = useTheme();

  const language = useAppSelector((state) => state.uiPreferences.language);
  const themeMode = useAppSelector((state) => state.uiPreferences.themeMode);
  const isOffline = useAppSelector((state) => state.auth.isOffline);

  const { data: meData, isLoading, isError, refetch } = useGetMeQuery();
  const [updateMe, { isLoading: isSavingName }] = useUpdateMeMutation();
  const [registerPushToken, { isLoading: isUpdatingPush }] = useRegisterPushTokenMutation();
  const [unregisterPushToken] = useUnregisterPushTokenMutation();

  const [displayName, setDisplayName] = useState('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);

  useEffect(() => {
    if (meData) {
      setDisplayName(meData.user.name);
      setAlertsEnabled(meData.bookNotificationsEnabled);
    }
  }, [meData]);

  const handleToggleBookAlerts = async (nextValue: boolean) => {
    if (isOffline || isUpdatingPush) {
      return;
    }

    if (nextValue) {
      const result = await requestAndGetExpoPushToken();
      if (result.status === 'denied') {
        Alert.alert(t('account.notificationsDeniedTitle'), t('account.notificationsDeniedBody'), [
          { text: t('actions.cancel'), style: 'cancel' },
          {
            text: t('account.openSettings'),
            onPress: () => {
              void Linking.openSettings();
            },
          },
        ]);
        return;
      }
      if (result.status !== 'granted') {
        return;
      }
      setAlertsEnabled(true);
      try {
        await registerPushToken({
          expoPushToken: result.token,
          platform: result.platform,
          bookNotificationsEnabled: true,
        }).unwrap();
      } catch {
        setAlertsEnabled(meData?.bookNotificationsEnabled ?? false);
      }
      return;
    }

    const storedToken = readStoredPushToken();
    setAlertsEnabled(false);
    if (!storedToken) {
      return;
    }
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    try {
      await registerPushToken({
        expoPushToken: storedToken,
        platform,
        bookNotificationsEnabled: false,
      }).unwrap();
    } catch {
      setAlertsEnabled(meData?.bookNotificationsEnabled ?? true);
    }
  };

  const bestEffortUnregisterPushToken = async () => {
    const storedToken = readStoredPushToken();
    if (!storedToken) {
      return;
    }
    try {
      await unregisterPushToken({ expoPushToken: storedToken }).unwrap();
    } catch {
      // Best-effort unregister before sign-out; offline sign-out is still covered by sign-in reclaim.
    } finally {
      clearStoredPushToken();
    }
  };

  const handleSaveName = async () => {
    const trimmed = displayName.trim();
    if (trimmed.length === 0 || trimmed.length > SYSTEM_LIMITS.maxUserNameLength) {
      return;
    }
    setSaveNotice(null);
    try {
      await updateMe({ name: trimmed }).unwrap();
      setSaveNotice(t('account.savedNotice'));
    } catch {
      // Offline or validation error handled by banner.
    }
  };

  const handleSelectLanguage = async (nextLang: SupportedUiLanguage) => {
    await setAppLanguage(nextLang, { dispatch });
    if (!isOffline) {
      try {
        await updateMe({ preferredLanguage: nextLang }).unwrap();
      } catch {
        // Local preference stays active even if network fails.
      }
    }
  };

  const handleSelectTheme = (nextMode: ThemeMode) => {
    writeThemeMode(nextMode);
    dispatch(setThemeMode(nextMode));
  };

  const handleSignOut = async () => {
    setSecurityError(null);
    setSigningOut(true);
    try {
      // Unregister push token BEFORE revoking session so the endpoint is still authenticated.
      await bestEffortUnregisterPushToken();
      await authClient.signOut();
    } catch {
      // Always complete local wipe even when offline.
    } finally {
      await performLocalSessionWipe({
        dispatch,
        resetApiStateAction: () => baseApi.util.resetApiState(),
        noticeKey: null,
      });
      setSigningOut(false);
      router.replace('/(auth)/sign-in');
    }
  };

  const handleSignOutAllDevices = async () => {
    if (isOffline) {
      setSecurityError(t('account.signOutAllOfflineError'));
      return;
    }

    setSecurityError(null);
    setRevokingAll(true);
    try {
      await bestEffortUnregisterPushToken();
      const result = await authClient.revokeSessions();
      if (result.error) {
        setSecurityError(t('account.signOutAllOfflineError'));
        return;
      }

      await performLocalSessionWipe({
        dispatch,
        resetApiStateAction: () => baseApi.util.resetApiState(),
        noticeKey: null,
      });
      router.replace('/(auth)/sign-in');
    } catch {
      setSecurityError(t('account.signOutAllOfflineError'));
    } finally {
      setRevokingAll(false);
    }
  };

  const storageUsedMb = bytesToMegabytes(meData?.quota.storageBytesUsed ?? 0);
  const storageLimitMb = bytesToMegabytes(
    meData?.quota.storageBytesLimit ?? SYSTEM_LIMITS.freeByokStorageCapBytes,
  );
  const storageRatio =
    meData && meData.quota.storageBytesLimit > 0
      ? Math.min(1, meData.quota.storageBytesUsed / meData.quota.storageBytesLimit)
      : 0;

  return (
    <Screen
      scrollable
      offlineBanner={isOffline}
      offlineMessage={t('offlineBanner')}
      testID="account-settings-screen"
      header={<AppHeader title={t('account.title')} onBack={() => router.back()} />}
    >
      {isLoading && !meData ? (
        <StateView mode="loading" />
      ) : isError && !meData ? (
        <StateView mode="error" onAction={() => void refetch()} />
      ) : (
        <View style={{ gap: spacing.lg, paddingBottom: spacing.xl }}>
          <Surface variant="card" padding="md" radiusToken="lg">
            <View style={{ gap: spacing.md }}>
              <AppText variant="sectionTitle" color="inkPrimary">
                {t('account.profileSection')}
              </AppText>

              <TextField
                label={t('account.nameLabel')}
                value={displayName}
                onChangeText={setDisplayName}
                maxLength={SYSTEM_LIMITS.maxUserNameLength}
                editable={!isOffline}
                testID="account-name-input"
              />

              <View style={[styles.rowBetween, { gap: spacing.sm }]}>
                <View style={{ flex: 1, gap: spacing.xxs }}>
                  <AppText variant="caption" color="inkMuted">
                    {t('account.emailLabel')}
                  </AppText>
                  <AppText variant="body" color="inkPrimary">
                    {meData?.user.email ?? ''}
                  </AppText>
                </View>

                <View
                  style={[
                    styles.modeBadge,
                    {
                      backgroundColor: colors.accentSoft,
                      borderRadius: radius.full,
                      paddingHorizontal: spacing.ms,
                      paddingVertical: spacing.xs,
                    },
                  ]}
                >
                  <AppText variant="caption" color="accentPrimary">
                    {meData?.profile.activeQuotaMode === 'managed'
                      ? t('account.quotaModes.managed')
                      : t('account.quotaModes.byok')}
                  </AppText>
                </View>
              </View>

              {saveNotice ? (
                <AppText variant="caption" color="statusSuccess">
                  {saveNotice}
                </AppText>
              ) : null}

              <Button
                variant="secondary"
                disabled={
                  isOffline ||
                  displayName.trim().length === 0 ||
                  displayName.trim() === meData?.user.name
                }
                loading={isSavingName}
                label={t('account.saveName')}
                onPress={() => void handleSaveName()}
                testID="account-save-name-button"
              />
            </View>
          </Surface>

          <Surface variant="card" padding="md" radiusToken="lg">
            <View style={{ gap: spacing.sm }}>
              <AppText variant="sectionTitle" color="inkPrimary">
                {t('account.storageSection')}
              </AppText>
              <AppText variant="subhead" color="inkSecondary">
                {t('account.storageUsage', {
                  used: formatNumber(storageUsedMb),
                  limit: formatNumber(storageLimitMb),
                })}
              </AppText>
              <View
                style={[
                  styles.meterTrack,
                  {
                    backgroundColor: colors.bgSubtle,
                    borderRadius: radius.full,
                  },
                ]}
              >
                <View
                  style={[
                    styles.meterFill,
                    {
                      width: `${Math.max(4, Math.round(storageRatio * 100))}%`,
                      backgroundColor: colors.accentPrimary,
                      borderRadius: radius.full,
                    },
                  ]}
                />
              </View>
            </View>
          </Surface>

          <Surface variant="card" padding="md" radiusToken="lg">
            <View style={{ gap: spacing.md }}>
              <AppText variant="sectionTitle" color="inkPrimary">
                {t('account.preferencesSection')}
              </AppText>

              <View style={{ gap: spacing.xs }}>
                <AppText variant="label" color="inkSecondary">
                  {t('account.languageLabel')}
                </AppText>
                <View style={[styles.chipRow, { gap: spacing.sm }]}>
                  {(['en', 'ar'] as const).map((lang) => {
                    const selected = language === lang;
                    return (
                      <Pressable
                        key={lang}
                        onPress={() => void handleSelectLanguage(lang)}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        testID={`account-lang-${lang}`}
                        style={[
                          styles.choiceChip,
                          {
                            backgroundColor: selected ? colors.accentSoft : colors.bgSubtle,
                            borderColor: selected ? colors.accentPrimary : colors.borderHairline,
                            borderRadius: radius.md,
                            borderCurve: 'continuous',
                            paddingHorizontal: spacing.md,
                          },
                        ]}
                      >
                        <AppText variant="label" color={selected ? 'accentPrimary' : 'inkPrimary'}>
                          {lang === 'en' ? 'English' : 'العربية'}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <Divider />

              <View style={{ gap: spacing.xs }}>
                <AppText variant="label" color="inkSecondary">
                  {t('account.themeLabel')}
                </AppText>
                <View style={[styles.chipRow, { gap: spacing.sm }]}>
                  {(['system', 'light', 'dark'] as const).map((mode) => {
                    const selected = themeMode === mode;
                    return (
                      <Pressable
                        key={mode}
                        onPress={() => handleSelectTheme(mode)}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        testID={`account-theme-${mode}`}
                        style={[
                          styles.choiceChip,
                          {
                            backgroundColor: selected ? colors.accentSoft : colors.bgSubtle,
                            borderColor: selected ? colors.accentPrimary : colors.borderHairline,
                            borderRadius: radius.md,
                            borderCurve: 'continuous',
                            paddingHorizontal: spacing.ms,
                          },
                        ]}
                      >
                        <AppText variant="label" color={selected ? 'accentPrimary' : 'inkPrimary'}>
                          {t(`account.themes.${mode}`)}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>
          </Surface>

          <Surface variant="card" padding="md" radiusToken="lg">
            <View style={[styles.rowBetween, { gap: spacing.md }]}>
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <AppText variant="sectionTitle" color="inkPrimary">
                  {t('account.bookAlertsTitle')}
                </AppText>
                <AppText variant="caption" color="inkSecondary">
                  {t('account.bookAlertsDescription')}
                </AppText>
              </View>
              <Switch
                value={alertsEnabled}
                onValueChange={(value) => void handleToggleBookAlerts(value)}
                disabled={isOffline || isUpdatingPush}
                trackColor={{ false: colors.borderHairline, true: colors.accentPrimary }}
                accessibilityLabel={t('account.bookAlertsTitle')}
                testID="account-book-alerts-switch"
              />
            </View>
          </Surface>

          <Surface variant="card" padding="md" radiusToken="lg">
            <View style={{ gap: spacing.sm }}>
              <AppText variant="sectionTitle" color="inkPrimary">
                {t('account.securitySection')}
              </AppText>

              {securityError ? (
                <AppText variant="subhead" color="statusDanger" accessibilityRole="alert">
                  {securityError}
                </AppText>
              ) : null}

              <Button
                variant="secondary"
                fullWidth
                leadingIcon={LogOut}
                loading={signingOut}
                label={t('account.signOut')}
                onPress={() => void handleSignOut()}
                testID="account-sign-out-button"
              />

              <Button
                variant="destructive"
                fullWidth
                leadingIcon={ShieldAlert}
                loading={revokingAll}
                label={t('account.signOutAll')}
                onPress={() => void handleSignOutAllDevices()}
                testID="account-sign-out-all-button"
              />
            </View>
          </Surface>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modeBadge: {
    alignSelf: 'center',
  },
  meterTrack: {
    height: 8,
    width: '100%',
    overflow: 'hidden',
  },
  meterFill: {
    height: 8,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  choiceChip: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
  },
});
