/**
 * WHY AppText CENTRALIZES FONT SELECTION, ANDROID PADDING, AND BIDI ALIGNMENT:
 * 1. When bundled fonts are loaded, `resolveTypographyStyle` emits static `fontFamily`
 *    and omits `fontWeight` to prevent synthetic bold on iOS/Android (AC-4).
 * 2. When an English screen renders Arabic characters (for example, an Arabic book title),
 *    `script="auto"` automatically switches to `IBMPlexSansArabic_*` (AC-4).
 * 3. `includeFontPadding: false` aligns Arabic ascenders and English baselines cleanly on Android.
 * 4. `allowFontScaling` is never disabled; `maxFontSizeMultiplier` bounds compact chrome (AC-8).
 */
import React from 'react';
import { Text, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import {
  resolveTypographyStyle,
  useTheme,
  type SemanticColorPalette,
  type TextScriptHint,
  type TypographyVariant,
} from '@/core/theme';

export interface AppTextProps extends Omit<TextProps, 'style'> {
  readonly variant?: TypographyVariant;
  readonly color?: keyof SemanticColorPalette;
  readonly script?: TextScriptHint;
  readonly align?: 'auto' | 'start' | 'end' | 'center';
  readonly style?: StyleProp<TextStyle>;
}

function extractTextSample(children: React.ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') {
    return String(children);
  }
  if (Array.isArray(children)) {
    return children.map((child) => extractTextSample(child)).join('');
  }
  return '';
}

export function AppText({
  variant = 'body',
  color = 'inkPrimary',
  script = 'auto',
  align = 'auto',
  maxFontSizeMultiplier,
  style,
  children,
  ...rest
}: AppTextProps) {
  const { colors, language, isRtl, fontsLoaded } = useTheme();
  const textSample = script === 'auto' && language === 'en' ? extractTextSample(children) : '';

  const resolvedType = resolveTypographyStyle({
    variant,
    language,
    script,
    textSample,
    fontsLoaded,
  });

  const resolvedTextAlign: TextStyle['textAlign'] =
    align === 'center'
      ? 'center'
      : align === 'end'
        ? isRtl
          ? 'left'
          : 'right'
        : isRtl
          ? 'right'
          : 'left';

  const resolvedWritingDirection: TextStyle['writingDirection'] =
    script === 'en' ? 'ltr' : script === 'ar' ? 'rtl' : isRtl ? 'rtl' : 'ltr';

  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? resolvedType.maxFontSizeMultiplier}
      style={[
        {
          color: colors[color],
          fontFamily: resolvedType.fontFamily,
          fontWeight: resolvedType.fontWeight,
          fontSize: resolvedType.fontSize,
          lineHeight: resolvedType.lineHeight,
          textAlign: resolvedTextAlign,
          writingDirection: resolvedWritingDirection,
          includeFontPadding: false,
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </Text>
  );
}
