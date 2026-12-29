/**
 * WHY BottomSheet WRAPS UNIVERSAL @expo/ui BottomSheet + RNHostView:
 * Per Spec 0003 (AC-3, AC-6) and `expo-ui`, sheets use native Jetpack Compose / SwiftUI
 * `BottomSheet` from `@expo/ui` rather than custom Reanimated overlays. Wrapping children
 * in `<RNHostView matchContents>` with explicit `direction: isRtl ? 'rtl' : 'ltr'` ensures
 * React Native editorial content sizes to fit and mirrors live in Arabic RTL while
 * `containerColor={colors.bgSurface}` matches the active light or dark theme seamlessly.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { BottomSheet as ExpoBottomSheet, Host, RNHostView, type SnapPoint } from '@expo/ui';
import { X } from 'lucide-react-native';
import { useTheme } from '@/core/theme';
import { AppText } from './app-text';
import { Divider } from './divider';
import { IconButton } from './icon-button';

export interface BottomSheetProps {
  readonly isPresented: boolean;
  readonly onDismiss: () => void;
  readonly title: string;
  readonly children: React.ReactNode;
  readonly snapPoints?: SnapPoint[];
  readonly testID?: string;
}

export function BottomSheet({
  isPresented,
  onDismiss,
  title,
  children,
  snapPoints,
  testID,
}: BottomSheetProps) {
  const { colors, spacing, direction } = useTheme();
  const { t } = useTranslation('navigation');

  return (
    <Host style={styles.host}>
      <ExpoBottomSheet
        isPresented={isPresented}
        onDismiss={onDismiss}
        snapPoints={snapPoints}
        containerColor={colors.bgSurface}
        showDragIndicator
        contentPadding={0}
        testID={testID}
      >
        <RNHostView matchContents={{ vertical: true }}>
          <View
            style={[
              styles.sheetContent,
              {
                backgroundColor: colors.bgSurface,
                direction,
                paddingHorizontal: spacing.md,
                paddingTop: spacing.xs,
                paddingBottom: spacing.lg,
                gap: spacing.ms,
              },
            ]}
          >
            <View style={[styles.headerRow, { gap: spacing.sm }]}>
              <AppText variant="sectionTitle" color="inkPrimary" style={styles.title}>
                {title}
              </AppText>
              <IconButton
                icon={X}
                accessibilityLabel={t('closeSheet')}
                onPress={onDismiss}
                style={{ marginEnd: -spacing.sm }}
              />
            </View>
            <Divider />
            <View style={{ gap: spacing.ms }}>{children}</View>
          </View>
        </RNHostView>
      </ExpoBottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
  sheetContent: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    flex: 1,
  },
});
