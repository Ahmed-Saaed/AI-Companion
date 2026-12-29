import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/core/theme';

export interface DividerProps {
  readonly style?: StyleProp<ViewStyle>;
}

export function Divider({ style }: DividerProps) {
  const { colors } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[
        {
          height: StyleSheet.hairlineWidth,
          width: '100%',
          backgroundColor: colors.borderHairline,
        },
        style,
      ]}
    />
  );
}
