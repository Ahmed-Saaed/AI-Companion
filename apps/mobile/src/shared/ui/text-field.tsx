/**
 * WHY TextField SUPPORTS inputDirection='ltr' AND EXPLICIT BIDI ALIGNMENT:
 * Emails, URLs, and BYOK API keys must always read left-to-right even when the app UI is
 * in Arabic RTL, while free-form notes and titles follow the active language direction.
 * Focus uses `accentPrimary` (and `statusDanger` on error) for >= 3:1 border contrast (AC-6).
 */
import React, { useState } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { resolveTypographyStyle, useTheme } from '@/core/theme';
import { AppText } from './app-text';

export type TextFieldRef = React.ComponentRef<typeof TextInput>;

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  readonly label: string;
  readonly helperText?: string;
  readonly errorText?: string;
  readonly inputDirection?: 'auto' | 'ltr';
  readonly inputRef?: React.RefObject<TextFieldRef | null>;
  readonly containerStyle?: StyleProp<ViewStyle>;
}

export function TextField({
  label,
  helperText,
  errorText,
  inputDirection = 'auto',
  inputRef,
  multiline = false,
  editable = true,
  containerStyle,
  onFocus,
  onBlur,
  ...rest
}: TextFieldProps) {
  const { colors, spacing, radius, language, isRtl, fontsLoaded } = useTheme();
  const [focused, setFocused] = useState(false);

  const isForcedLtr = inputDirection === 'ltr';
  const resolvedType = resolveTypographyStyle({
    variant: 'body',
    language,
    script: isForcedLtr ? 'en' : 'auto',
    fontsLoaded,
  });

  const borderColor = errorText
    ? colors.statusDanger
    : focused
      ? colors.accentPrimary
      : colors.borderHairline;

  const writingDirection = isForcedLtr ? 'ltr' : isRtl ? 'rtl' : 'ltr';
  const textAlign = isForcedLtr ? 'left' : isRtl ? 'right' : 'left';

  return (
    <View style={[styles.container, { gap: spacing.xs }, containerStyle]}>
      <AppText variant="label" color="inkPrimary">
        {label}
      </AppText>

      <TextInput
        ref={inputRef}
        editable={editable}
        multiline={multiline}
        placeholderTextColor={colors.inkMuted}
        selectionColor={colors.accentPrimary}
        maxFontSizeMultiplier={resolvedType.maxFontSizeMultiplier}
        accessibilityLabel={label}
        accessibilityState={{ disabled: !editable }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[
          styles.input,
          {
            backgroundColor: editable ? colors.bgSubtle : colors.borderHairline,
            borderColor,
            borderWidth: focused || Boolean(errorText) ? 1.5 : 1,
            borderRadius: radius.md,
            borderCurve: 'continuous',
            paddingHorizontal: spacing.ms,
            paddingVertical: spacing.ms,
            color: colors.inkPrimary,
            fontFamily: resolvedType.fontFamily,
            fontWeight: resolvedType.fontWeight,
            fontSize: resolvedType.fontSize,
            lineHeight: resolvedType.lineHeight,
            textAlign,
            writingDirection,
            minHeight: multiline ? 104 : 48,
            textAlignVertical: multiline ? 'top' : 'center',
            includeFontPadding: false,
          },
        ]}
        {...rest}
      />

      {errorText ? (
        <AppText variant="caption" color="statusDanger" accessibilityLiveRegion="polite">
          {errorText}
        </AppText>
      ) : helperText ? (
        <AppText variant="caption" color="inkMuted">
          {helperText}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  input: {
    width: '100%',
  },
});
