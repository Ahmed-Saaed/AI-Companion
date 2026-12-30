/**
 * WHY CitationChip ISOLATES MIXED-SCRIPT TITLES AND ENFORCES 48dp TOUCH TARGETS:
 * Grounded answers routinely cite English PDFs inside Arabic prose (or Arabic books inside
 * English prose). `isolateBidi(documentTitle)` prevents punctuation scrambling, `formatNumber`
 * keeps page digits Western (0-9), and `minHeight: 48` keeps every citation easily tappable.
 */
import React from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight } from 'lucide-react-native';
import { formatNumber, isolateBidi } from '@/core/i18n';
import { useTheme } from '@/core/theme';
import { AppText } from './app-text';
import { Icon } from './icon';

export interface CitationChipProps {
  readonly indexLabel: string;
  readonly documentTitle: string;
  readonly pageNumber?: number | null;
  readonly pageEnd?: number | null;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function CitationChip({
  indexLabel,
  documentTitle,
  pageNumber,
  pageEnd,
  onPress,
  testID,
  style,
}: CitationChipProps) {
  const { colors, spacing, radius } = useTheme();
  const { t } = useTranslation('common');

  const isolatedTitle = isolateBidi(documentTitle);
  const formattedPage =
    typeof pageNumber === 'number' && Number.isFinite(pageNumber) ? formatNumber(pageNumber) : null;
  const formattedPageEnd =
    typeof pageEnd === 'number' &&
    Number.isFinite(pageEnd) &&
    typeof pageNumber === 'number' &&
    pageEnd > pageNumber
      ? formatNumber(pageEnd)
      : null;

  const pageLabel = formattedPage
    ? formattedPageEnd
      ? t('citation.pageRangeShort', { start: formattedPage, end: formattedPageEnd })
      : t('citation.pageShort', { page: formattedPage })
    : null;

  const accessibilityLabel = formattedPage
    ? t('citation.accessibilityLabel', {
        index: indexLabel,
        title: documentTitle,
        page: formattedPageEnd ? `${formattedPage}–${formattedPageEnd}` : formattedPage,
      })
    : t('citation.accessibilityLabelNoPage', {
        index: indexLabel,
        title: documentTitle,
      });

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: colors.accentSoft,
          borderColor: colors.accentPrimary,
          borderRadius: radius.md,
          borderCurve: 'continuous',
          paddingHorizontal: spacing.ms,
          paddingVertical: spacing.sm,
          gap: spacing.sm,
          opacity: pressed ? 0.78 : 1,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.indexBadge,
          {
            backgroundColor: colors.accentPrimary,
            borderRadius: radius.full,
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.xxs,
          },
        ]}
      >
        <AppText variant="caption" color="accentOnPrimary" maxFontSizeMultiplier={1.25}>
          {indexLabel}
        </AppText>
      </View>

      <View style={styles.textGroup}>
        <AppText
          variant="label"
          color="accentPrimary"
          numberOfLines={1}
          maxFontSizeMultiplier={1.25}
        >
          {isolatedTitle}
        </AppText>
        {pageLabel ? (
          <AppText variant="caption" color="inkSecondary" maxFontSizeMultiplier={1.25}>
            {pageLabel}
          </AppText>
        ) : null}
      </View>

      <Icon icon={ArrowUpRight} size="sm" color="accentPrimary" mirrorInRtl />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  indexBadge: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  textGroup: {
    flex: 1,
  },
});
