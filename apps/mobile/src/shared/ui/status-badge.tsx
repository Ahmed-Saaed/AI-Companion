import React from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock,
  FileText,
  Scissors,
  Sparkles,
  Trash2,
  UploadCloud,
  type LucideIcon,
} from 'lucide-react-native';
import type { DocumentIngestionState } from '@ai-companion/shared';
import { useTheme } from '@/core/theme';
import { AppText } from './app-text';
import { Icon } from './icon';
import { STATUS_BADGE_CONFIG, type StatusBadgeIconName } from './status-badge-config';

const BADGE_ICONS: Record<StatusBadgeIconName, LucideIcon> = {
  UploadCloud,
  Clock,
  FileText,
  Scissors,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Archive,
};

export interface StatusBadgeProps {
  readonly state: DocumentIngestionState;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function StatusBadge({ state, testID, style }: StatusBadgeProps) {
  const { colors, spacing, radius, reducedMotion } = useTheme();
  const { t } = useTranslation('states');
  const spec = STATUS_BADGE_CONFIG[state];
  const label = t(`ingestion.${state}`);
  const IconComponent = BADGE_ICONS[spec.iconName];

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      style={[
        styles.pill,
        {
          backgroundColor: colors[spec.fillToken],
          borderColor: colors[spec.inkToken],
          borderRadius: radius.full,
          paddingHorizontal: spacing.ms,
          paddingVertical: spacing.xs,
          gap: spacing.xs,
        },
        style,
      ]}
    >
      {spec.active && !reducedMotion ? (
        <ActivityIndicator size="small" color={colors[spec.inkToken]} style={styles.spinner} />
      ) : (
        <Icon icon={IconComponent} size="sm" color={spec.inkToken} />
      )}
      <AppText variant="caption" color={spec.inkToken} maxFontSizeMultiplier={1.25}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderWidth: StyleSheet.hairlineWidth,
  },
  spinner: {
    transform: [{ scale: 0.72 }],
  },
});
