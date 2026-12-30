/**
 * WHY AuthShell MARKS pendingUnauthenticatedLanguageSync ON LANGUAGE TOGGLE:
 * Toggling EN/AR on an unauthenticated screen sets a transient Redux flag so that when
 * this user signs in next, their explicit choice pushes to PATCH /v1/me. If a different
 * user signs in without touching the toggle, their server preferredLanguage is adopted.
 */
import React, { type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BookOpen, Globe, ShieldCheck } from 'lucide-react-native';
import { setAppLanguage } from '@/core/i18n';
import { markPendingUnauthenticatedLanguageSync } from '@/core/store/auth.slice';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import { useTheme } from '@/core/theme';
import { AppText, Icon, Screen, Surface } from '@/shared/ui';

export interface AuthShellProps {
  readonly title: string;
  readonly subtitle: string;
  readonly noticeMessage?: string | null;
  readonly noticeTone?: 'info' | 'warning' | 'success';
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly testID?: string;
}

export function AuthShell({
  title,
  subtitle,
  noticeMessage,
  noticeTone = 'warning',
  children,
  footer,
  testID,
}: AuthShellProps) {
  const { t } = useTranslation('auth');
  const dispatch = useAppDispatch();
  const language = useAppSelector((state) => state.uiPreferences.language);
  const { colors, spacing, radius } = useTheme();

  const handleToggleLanguage = () => {
    const nextLanguage = language === 'en' ? 'ar' : 'en';
    dispatch(markPendingUnauthenticatedLanguageSync());
    void setAppLanguage(nextLanguage, { dispatch });
  };

  const noticeBg =
    noticeTone === 'success'
      ? colors.statusSuccessSoft
      : noticeTone === 'info'
        ? colors.statusInfoSoft
        : colors.statusWarningSoft;
  const noticeColor =
    noticeTone === 'success'
      ? 'statusSuccess'
      : noticeTone === 'info'
        ? 'statusInfo'
        : 'statusWarning';

  return (
    <Screen scrollable testID={testID}>
      <View style={[styles.container, { gap: spacing.lg, paddingVertical: spacing.md }]}>
        <View style={styles.topRow}>
          <View style={[styles.brandRow, { gap: spacing.sm }]}>
            <View
              style={[
                styles.emblem,
                {
                  backgroundColor: colors.accentSoft,
                  borderRadius: radius.md,
                  borderCurve: 'continuous',
                },
              ]}
            >
              <Icon icon={BookOpen} size="md" color="accentPrimary" decorative />
            </View>
            <AppText variant="sectionTitle" color="inkPrimary">
              {t('brand')}
            </AppText>
          </View>

          <Pressable
            onPress={handleToggleLanguage}
            accessibilityRole="button"
            accessibilityLabel={t('languageToggleA11y')}
            testID="auth-language-toggle"
            style={({ pressed }) => [
              styles.langButton,
              {
                backgroundColor: pressed ? colors.bgSubtle : colors.bgSurface,
                borderColor: colors.borderHairline,
                borderRadius: radius.full,
                paddingHorizontal: spacing.ms,
                gap: spacing.xs,
              },
            ]}
          >
            <Icon icon={Globe} size="sm" color="accentPrimary" decorative />
            <AppText variant="label" color="accentPrimary">
              {t('languageToggle')}
            </AppText>
          </Pressable>
        </View>

        <View style={{ gap: spacing.xs }}>
          <AppText variant="displayTitle" color="inkPrimary" accessibilityRole="header">
            {title}
          </AppText>
          <AppText variant="body" color="inkSecondary">
            {subtitle}
          </AppText>
        </View>

        {noticeMessage ? (
          <View
            accessibilityRole="alert"
            style={[
              styles.noticeBox,
              {
                backgroundColor: noticeBg,
                borderRadius: radius.md,
                borderCurve: 'continuous',
                padding: spacing.ms,
              },
            ]}
          >
            <AppText variant="subhead" color={noticeColor}>
              {noticeMessage}
            </AppText>
          </View>
        ) : null}

        <Surface variant="card" padding="lg" radiusToken="lg">
          <View style={{ gap: spacing.md }}>{children}</View>
        </Surface>

        {footer ? <View style={{ gap: spacing.sm }}>{footer}</View> : null}

        <View style={[styles.trustRow, { gap: spacing.xs, paddingTop: spacing.xs }]}>
          <Icon icon={ShieldCheck} size="sm" color="inkMuted" decorative />
          <AppText variant="caption" color="inkMuted" style={styles.trustText}>
            {t('trustNote')}
          </AppText>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  emblem: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  langButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  noticeBox: {
    width: '100%',
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  trustText: {
    flexShrink: 1,
  },
});
