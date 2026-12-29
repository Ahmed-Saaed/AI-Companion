/**
 * WHY IconButton REQUIRES accessibilityLabel AND 48dp MINIMUM BOUNDS:
 * Icon-only controls have no visible text for screen readers. Requiring a localized
 * `accessibilityLabel` and locking `minWidth: 48` / `minHeight: 48` guarantees accessible
 * touch targets on Android and iOS (AC-6).
 */
import React from 'react';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme, type IconSizeToken, type SemanticColorPalette } from '@/core/theme';
import { Icon } from './icon';

export type IconButtonVariant = 'ghost' | 'subtle' | 'primary';

export interface IconButtonProps {
  readonly icon: LucideIcon;
  readonly accessibilityLabel: string;
  readonly variant?: IconButtonVariant;
  readonly size?: IconSizeToken;
  readonly mirrorInRtl?: boolean;
  readonly disabled?: boolean;
  readonly onPress?: () => void;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function IconButton({
  icon,
  accessibilityLabel,
  variant = 'ghost',
  size = 'md',
  mirrorInRtl,
  disabled = false,
  onPress,
  testID,
  style,
}: IconButtonProps) {
  const { colors, radius } = useTheme();

  const backgroundMap: Record<IconButtonVariant, string> = {
    ghost: 'transparent',
    subtle: colors.bgSubtle,
    primary: colors.accentPrimary,
  };

  const iconColorMap: Record<IconButtonVariant, keyof SemanticColorPalette> = {
    ghost: 'inkPrimary',
    subtle: 'inkPrimary',
    primary: 'accentOnPrimary',
  };

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: backgroundMap[variant],
          borderRadius: radius.md,
          borderCurve: 'continuous',
          opacity: disabled ? 0.4 : pressed ? 0.72 : 1,
        },
        style,
      ]}
    >
      <Icon icon={icon} size={size} color={iconColorMap[variant]} mirrorInRtl={mirrorInRtl} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minWidth: 48,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
