/**
 * WHY CANONICAL DIRECTIONAL ICON MIRRORING:
 * Only directional navigation/flow icons (chevrons, arrows, send, reply) should mirror
 * horizontally in Arabic RTL. Universal icons (checkmarks, search, clocks, sparkles)
 * must never flip. Isolating `DIRECTIONAL_ICON_NAMES` keeps mirroring consistent and testable.
 */
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme, type IconSizeToken, type SemanticColorPalette } from '@/core/theme';

export const DIRECTIONAL_ICON_NAMES = [
  'ChevronLeft',
  'ChevronRight',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUpRight',
  'ExternalLink',
  'SendHorizontal',
  'Reply',
] as const;

export type DirectionalIconName = (typeof DIRECTIONAL_ICON_NAMES)[number];

const directionalIconSet: ReadonlySet<string> = new Set(DIRECTIONAL_ICON_NAMES);

export function shouldMirrorIconInRtl(
  iconName: string | undefined,
  isRtl: boolean,
  explicitMirrorInRtl?: boolean,
): boolean {
  if (!isRtl) {
    return false;
  }
  if (typeof explicitMirrorInRtl === 'boolean') {
    return explicitMirrorInRtl;
  }
  return iconName ? directionalIconSet.has(iconName) : false;
}

export interface IconProps {
  readonly icon: LucideIcon;
  readonly size?: IconSizeToken;
  readonly color?: keyof SemanticColorPalette;
  readonly rawColor?: string;
  readonly mirrorInRtl?: boolean;
  readonly strokeWidth?: number;
  readonly decorative?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

export function Icon({
  icon: IconComponent,
  size = 'md',
  color = 'inkPrimary',
  rawColor,
  mirrorInRtl,
  strokeWidth = 1.9,
  decorative = true,
  style,
}: IconProps) {
  const { colors, iconSize, isRtl } = useTheme();
  const iconName = IconComponent.displayName ?? IconComponent.name;
  const shouldMirror = shouldMirrorIconInRtl(iconName, isRtl, mirrorInRtl);

  return (
    <View
      accessible={!decorative}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      style={[shouldMirror ? { transform: [{ scaleX: -1 }] } : undefined, style]}
    >
      <IconComponent
        size={iconSize[size]}
        color={rawColor ?? colors[color]}
        strokeWidth={strokeWidth}
      />
    </View>
  );
}
