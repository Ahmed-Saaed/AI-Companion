/**
 * WHY Surface AND Divider LIVE AS EDITORIAL PRIMITIVES:
 * Warm editorial surfaces use subtle hairline borders and continuous corner curves rather
 * than heavy drop shadows, especially in dark mode where shadows vanish into charcoal.
 */
import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { useTheme, type RadiusToken, type SpacingToken } from '@/core/theme';

export type SurfaceVariant = 'card' | 'subtle' | 'elevated' | 'canvas';

export interface SurfaceProps extends Omit<ViewProps, 'style'> {
  readonly variant?: SurfaceVariant;
  readonly padding?: SpacingToken;
  readonly radiusToken?: RadiusToken;
  readonly style?: StyleProp<ViewStyle>;
  readonly children?: React.ReactNode;
}

export function Surface({
  variant = 'card',
  padding = 'md',
  radiusToken = 'md',
  style,
  children,
  ...rest
}: SurfaceProps) {
  const { colors, spacing, radius, shadows, scheme } = useTheme();

  const backgroundColor =
    variant === 'subtle'
      ? colors.bgSubtle
      : variant === 'canvas'
        ? colors.bgCanvas
        : colors.bgSurface;

  const boxShadow =
    scheme === 'dark'
      ? shadows.none
      : variant === 'elevated'
        ? shadows.raised
        : variant === 'card'
          ? shadows.card
          : shadows.none;

  return (
    <View
      style={[
        {
          backgroundColor,
          padding: spacing[padding],
          borderRadius: radius[radiusToken],
          borderCurve: 'continuous',
          borderWidth: variant === 'canvas' ? 0 : 1,
          borderColor: colors.borderHairline,
          boxShadow,
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
}
