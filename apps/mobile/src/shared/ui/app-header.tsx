/**
 * WHY CUSTOM AppHeader WITH Expo Router headerShown: false:
 * Native stack headers do not mirror immediately on live RTL language switches without an
 * app restart. Rendering `AppHeader` inside `Screen` (which sets `direction: 'rtl' | 'ltr'`)
 * flips back chevrons, title alignment, and trailing actions live in English and Arabic (AC-3).
 */
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react-native';
import { useTheme } from '@/core/theme';
import { AppText } from './app-text';
import { IconButton } from './icon-button';

export interface AppHeaderProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly onBack?: () => void;
  readonly backLabel?: string;
  readonly trailing?: React.ReactNode;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function AppHeader({
  title,
  subtitle,
  onBack,
  backLabel,
  trailing,
  testID,
  style,
}: AppHeaderProps) {
  const { colors, spacing } = useTheme();
  const { t } = useTranslation('navigation');

  return (
    <View
      testID={testID}
      style={[
        styles.container,
        {
          backgroundColor: colors.bgCanvas,
          borderBottomColor: colors.borderHairline,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          gap: spacing.sm,
        },
        style,
      ]}
    >
      {onBack ? (
        <IconButton
          icon={ChevronLeft}
          mirrorInRtl
          accessibilityLabel={backLabel ?? t('back')}
          onPress={onBack}
          style={{ marginStart: -spacing.sm }}
        />
      ) : null}

      <View style={styles.titleBlock}>
        <AppText variant="screenTitle" color="inkPrimary" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="inkSecondary" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>

      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleBlock: {
    flex: 1,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
