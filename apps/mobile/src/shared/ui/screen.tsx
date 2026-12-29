/**
 * WHY Screen COMBINES EXPLICIT direction, SAFE AREAS, AND KEYBOARD-CONTROLLER:
 * 1. Explicit `direction: isRtl ? 'rtl' : 'ltr'` on the root container mirrors every row
 *    and logical inset (`marginStart`/`paddingEnd`) live without restarting the app (AC-3).
 * 2. `KeyboardAwareScrollView` + `KeyboardStickyView` from `react-native-keyboard-controller`
 *    keep focused `TextField` inputs and sticky primary buttons cleanly above the Android
 *    and iOS soft keyboard with `keyboardShouldPersistTaps="handled"` (AC-7).
 */
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useTheme } from '@/core/theme';
import { StateView } from './state-view';

export interface ScreenProps {
  readonly children: React.ReactNode;
  readonly scrollable?: boolean;
  readonly header?: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly offlineBanner?: boolean;
  readonly offlineMessage?: string;
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

export function Screen({
  children,
  scrollable = false,
  header,
  footer,
  offlineBanner = false,
  offlineMessage,
  contentContainerStyle,
  style,
  testID,
}: ScreenProps) {
  const { colors, spacing, direction } = useTheme();
  const insets = useSafeAreaInsets();

  const bodyPadding: ViewStyle = {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: footer ? spacing.lg : Math.max(spacing.xl, insets.bottom + spacing.md),
    gap: spacing.md,
  };

  return (
    <View
      testID={testID}
      style={[
        styles.root,
        {
          backgroundColor: colors.bgCanvas,
          paddingTop: insets.top,
          direction,
        },
        style,
      ]}
    >
      {header}

      {offlineBanner ? (
        <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.sm }}>
          <StateView mode="offline" title={offlineMessage} />
        </View>
      ) : null}

      {scrollable ? (
        <KeyboardAwareScrollView
          style={styles.flex}
          contentContainerStyle={[bodyPadding, contentContainerStyle]}
          keyboardShouldPersistTaps="handled"
          bottomOffset={24}
          showsVerticalScrollIndicator={false}
        >
          {children}
        </KeyboardAwareScrollView>
      ) : (
        <View style={[styles.flex, bodyPadding, contentContainerStyle]}>{children}</View>
      )}

      {footer ? (
        <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom }}>
          <View
            style={[
              styles.footer,
              {
                backgroundColor: colors.bgSurface,
                borderTopColor: colors.borderHairline,
                paddingHorizontal: spacing.md,
                paddingTop: spacing.ms,
                paddingBottom: Math.max(spacing.ms, insets.bottom),
              },
            ]}
          >
            {footer}
          </View>
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  footer: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
