/**
 * WHY Button ENFORCES 48dp TOUCH TARGETS AND LOGICAL ROW DIRECTION:
 * Every interactive control meets Android/WCAG 48dp minimum height (AC-6), uses
 * `flexDirection: 'row'` (never `row-reverse` so Yoga `direction: 'rtl'` mirrors once),
 * and keeps `accessibilityLabel` intact even while a loading spinner replaces text.
 */
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme, type SemanticColorPalette } from '@/core/theme';
import { AppText } from './app-text';
import { Icon } from './icon';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  readonly label: string;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly leadingIcon?: LucideIcon;
  readonly trailingIcon?: LucideIcon;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly fullWidth?: boolean;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  variant = 'primary',
  size = 'md',
  leadingIcon,
  trailingIcon,
  loading = false,
  disabled = false,
  fullWidth = false,
  onPress,
  accessibilityLabel,
  testID,
  style,
}: ButtonProps) {
  const { colors, spacing, radius } = useTheme();
  const isDisabled = disabled || loading;

  const paletteMap: Record<
    ButtonVariant,
    {
      background: string;
      border: string;
      textToken: keyof SemanticColorPalette;
    }
  > = {
    primary: {
      background: colors.accentPrimary,
      border: colors.accentPrimary,
      textToken: 'accentOnPrimary',
    },
    secondary: {
      background: colors.bgSubtle,
      border: colors.borderHairline,
      textToken: 'inkPrimary',
    },
    ghost: {
      background: 'transparent',
      border: 'transparent',
      textToken: 'accentPrimary',
    },
    destructive: {
      background: colors.statusDangerSoft,
      border: colors.statusDanger,
      textToken: 'statusDanger',
    },
  };

  const sizeMap: Record<ButtonSize, { paddingHorizontal: number; paddingVertical: number }> = {
    sm: { paddingHorizontal: spacing.ms, paddingVertical: spacing.sm },
    md: { paddingHorizontal: spacing.md, paddingVertical: spacing.ms },
    lg: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  };

  const chosen = paletteMap[variant];
  const dimensions = sizeMap[size];

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: chosen.background,
          borderColor: chosen.border,
          borderWidth: variant === 'ghost' ? 0 : 1,
          borderRadius: radius.md,
          borderCurve: 'continuous',
          paddingHorizontal: dimensions.paddingHorizontal,
          paddingVertical: dimensions.paddingVertical,
          gap: spacing.sm,
          opacity: isDisabled ? 0.45 : pressed ? 0.78 : 1,
          alignSelf: fullWidth ? 'stretch' : 'auto',
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={colors[chosen.textToken]} />
      ) : (
        <>
          {leadingIcon ? <Icon icon={leadingIcon} size="sm" color={chosen.textToken} /> : null}
          <AppText variant="label" color={chosen.textToken} align="center">
            {label}
          </AppText>
          {trailingIcon ? <Icon icon={trailingIcon} size="sm" color={chosen.textToken} /> : null}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
