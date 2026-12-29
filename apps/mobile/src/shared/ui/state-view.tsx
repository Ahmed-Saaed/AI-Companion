/**
 * WHY StateView COVERS LOADING, EMPTY, ERROR, AND NON-BLOCKING OFFLINE BANNER:
 * Every async screen needs consistent, calm states without flashing empty copy on first load.
 * In `loading` mode, Reanimated 4 shared values (accessed via `.get()` / `.set()`) drive a
 * gentle skeleton pulse that disables automatically when `reducedMotion` is enabled (AC-8).
 */
import React, { useEffect } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { AlertCircle, BookOpen, RefreshCw, WifiOff } from 'lucide-react-native';
import { useTheme } from '@/core/theme';
import { AppText } from './app-text';
import { Button } from './button';
import { Icon } from './icon';
import { Surface } from './surface';

export type StateViewMode = 'loading' | 'empty' | 'error' | 'offline';

export interface StateViewProps {
  readonly mode: StateViewMode;
  readonly title?: string;
  readonly description?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function StateView({
  mode,
  title,
  description,
  actionLabel,
  onAction,
  testID,
  style,
}: StateViewProps) {
  const { colors, spacing, radius, motion, reducedMotion } = useTheme();
  const { t } = useTranslation('states');
  const { t: tCommon } = useTranslation('common');

  const pulseOpacity = useSharedValue(0.65);

  useEffect(() => {
    if (mode !== 'loading' || reducedMotion) {
      cancelAnimation(pulseOpacity);
      pulseOpacity.set(1);
      return;
    }

    pulseOpacity.set(0.45);
    pulseOpacity.set(withRepeat(withTiming(0.9, { duration: motion.slow * 2 }), -1, true));

    return () => {
      cancelAnimation(pulseOpacity);
    };
  }, [mode, motion.slow, pulseOpacity, reducedMotion]);

  const skeletonAnimatedStyle = useAnimatedStyle(() => ({
    opacity: pulseOpacity.get(),
  }));

  if (mode === 'offline') {
    return (
      <View
        testID={testID}
        accessible
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.offlineBanner,
          {
            backgroundColor: colors.statusWarningSoft,
            borderColor: colors.statusWarning,
            borderRadius: radius.md,
            borderCurve: 'continuous',
            paddingHorizontal: spacing.ms,
            paddingVertical: spacing.sm,
            gap: spacing.sm,
          },
          style,
        ]}
      >
        <Icon icon={WifiOff} size="sm" color="statusWarning" />
        <AppText variant="subhead" color="statusWarning" style={styles.bannerText}>
          {title ?? t('async.offlineBanner')}
        </AppText>
      </View>
    );
  }

  if (mode === 'loading') {
    return (
      <Surface
        testID={testID}
        variant="subtle"
        accessible
        accessibilityRole="progressbar"
        accessibilityState={{ busy: true }}
        style={[styles.slot, { gap: spacing.ms }, style]}
      >
        <Animated.View
          style={[
            styles.skeletonBarWide,
            { backgroundColor: colors.borderHairline, borderRadius: radius.sm },
            skeletonAnimatedStyle,
          ]}
        />
        <Animated.View
          style={[
            styles.skeletonBarShort,
            { backgroundColor: colors.borderHairline, borderRadius: radius.sm },
            skeletonAnimatedStyle,
          ]}
        />
        <AppText variant="label" color="inkPrimary">
          {title ?? t('async.loadingTitle')}
        </AppText>
        <AppText variant="subhead" color="inkSecondary">
          {description ?? t('async.loadingDescription')}
        </AppText>
      </Surface>
    );
  }

  const isError = mode === 'error';
  const resolvedTitle = title ?? t(isError ? 'async.errorTitle' : 'async.emptyTitle');
  const resolvedDescription =
    description ?? t(isError ? 'async.errorDescription' : 'async.emptyDescription');

  return (
    <Surface
      testID={testID}
      variant="card"
      style={[
        styles.slot,
        {
          gap: spacing.sm,
          backgroundColor: isError ? colors.statusDangerSoft : colors.bgSurface,
          borderColor: isError ? colors.statusDanger : colors.borderHairline,
        },
        style,
      ]}
    >
      <View style={[styles.iconHeader, { gap: spacing.sm }]}>
        <Icon
          icon={isError ? AlertCircle : BookOpen}
          size="md"
          color={isError ? 'statusDanger' : 'accentPrimary'}
        />
        <AppText variant="sectionTitle" color={isError ? 'statusDanger' : 'inkPrimary'}>
          {resolvedTitle}
        </AppText>
      </View>
      <AppText variant="subhead" color="inkSecondary">
        {resolvedDescription}
      </AppText>
      {onAction ? (
        <View style={{ marginTop: spacing.xs }}>
          <Button
            label={actionLabel ?? tCommon('actions.retry')}
            variant={isError ? 'destructive' : 'primary'}
            size="sm"
            leadingIcon={isError ? RefreshCw : undefined}
            onPress={onAction}
          />
        </View>
      ) : null}
    </Surface>
  );
}

const styles = StyleSheet.create({
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  bannerText: {
    flex: 1,
  },
  slot: {
    width: '100%',
  },
  iconHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  skeletonBarWide: {
    height: 16,
    width: '72%',
  },
  skeletonBarShort: {
    height: 12,
    width: '48%',
  },
});
