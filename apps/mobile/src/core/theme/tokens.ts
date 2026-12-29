/**
 * WHY ONE STATIC TOKEN AUTHORITY IN src/core/theme/tokens.ts:
 * Every color, typography step, spacing value, radius, icon size, elevation shadow,
 * and motion duration is defined once here (mirroring docs/ux/design.md). Keeping this
 * module pure TypeScript (no React Native runtime calls) lets Vitest verify contrast,
 * font fallback resolution, and palette parity cleanly in Node.
 */
import type { SupportedUiLanguage } from '@ai-companion/shared';
import type { ThemeMode } from '@/core/storage/preferences-store';

export type ResolvedColorScheme = 'light' | 'dark';

export interface SemanticColorPalette {
  readonly bgCanvas: string;
  readonly bgSurface: string;
  readonly bgSubtle: string;
  readonly borderHairline: string;
  readonly borderStrong: string;
  readonly inkPrimary: string;
  readonly inkSecondary: string;
  readonly inkMuted: string;
  readonly accentPrimary: string;
  readonly accentOnPrimary: string;
  readonly accentSoft: string;
  readonly statusInfo: string;
  readonly statusInfoSoft: string;
  readonly statusSuccess: string;
  readonly statusSuccessSoft: string;
  readonly statusWarning: string;
  readonly statusWarningSoft: string;
  readonly statusDanger: string;
  readonly statusDangerSoft: string;
  readonly statusNeutral: string;
  readonly statusNeutralSoft: string;
}

export const lightPalette = {
  bgCanvas: '#F7F4EE',
  bgSurface: '#FFFFFF',
  bgSubtle: '#EFEAE0',
  borderHairline: '#E5DFD3',
  borderStrong: '#8A8175',
  inkPrimary: '#1E242B',
  inkSecondary: '#4A5562',
  inkMuted: '#596370',
  accentPrimary: '#2F5D50',
  accentOnPrimary: '#FFFFFF',
  accentSoft: '#E3EFEA',
  statusInfo: '#2B5B84',
  statusInfoSoft: '#E6EFF7',
  statusSuccess: '#26664B',
  statusSuccessSoft: '#E4F1EA',
  statusWarning: '#8F5A12',
  statusWarningSoft: '#F7EFE1',
  statusDanger: '#A83232',
  statusDangerSoft: '#F9E8E8',
  statusNeutral: '#5C6570',
  statusNeutralSoft: '#ECEAE5',
} as const satisfies SemanticColorPalette;

export const darkPalette = {
  bgCanvas: '#141619',
  bgSurface: '#1C1F24',
  bgSubtle: '#252930',
  borderHairline: '#2E333C',
  borderStrong: '#6E7785',
  inkPrimary: '#F1EFEA',
  inkSecondary: '#A7B0BC',
  inkMuted: '#8E98A6',
  accentPrimary: '#6BA895',
  accentOnPrimary: '#0F1A17',
  accentSoft: '#1E332D',
  statusInfo: '#74A9D8',
  statusInfoSoft: '#1A2B3B',
  statusSuccess: '#63B38E',
  statusSuccessSoft: '#182E24',
  statusWarning: '#E0A44E',
  statusWarningSoft: '#332615',
  statusDanger: '#E57373',
  statusDangerSoft: '#381E20',
  statusNeutral: '#8D96A3',
  statusNeutralSoft: '#272B33',
} as const satisfies SemanticColorPalette;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  ms: 12,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

export type SpacingToken = keyof typeof spacing;

export const iconSize = {
  sm: 16,
  md: 20,
  lg: 24,
} as const;

export type IconSizeToken = keyof typeof iconSize;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 9999,
} as const;

export type RadiusToken = keyof typeof radius;

export const shadows = {
  none: 'none',
  card: '0 1px 2px rgba(20, 22, 25, 0.06)',
  raised: '0 4px 12px rgba(20, 22, 25, 0.10)',
  overlay: '0 8px 24px rgba(20, 22, 25, 0.18)',
} as const;

export type ShadowToken = keyof typeof shadows;

export const motion = {
  fast: 150,
  base: 240,
  slow: 360,
} as const;

export type MotionToken = keyof typeof motion;

export type TypographyVariant =
  | 'displayTitle'
  | 'screenTitle'
  | 'sectionTitle'
  | 'body'
  | 'bodyMedium'
  | 'subhead'
  | 'label'
  | 'caption';

export type SystemFontWeight = '400' | '500' | '600' | '700';

export interface TypographySpec {
  readonly enFontFamily: string;
  readonly arFontFamily: string;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly maxFontSizeMultiplier: number;
}

export interface SystemFallbackTypographySpec {
  readonly fontWeight: SystemFontWeight;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly maxFontSizeMultiplier: number;
}

/**
 * WHY STATIC FONT FAMILY NAMES WITHOUT fontWeight:
 * Bundling static per-weight font files (Newsreader, Inter, IBM Plex Sans Arabic)
 * requires omitting `fontWeight` when custom fonts are loaded so iOS and Android do not
 * synthesize fake bold or silently fall back to system fonts (AC-4).
 */
export const typography = {
  displayTitle: {
    enFontFamily: 'Newsreader_600SemiBold',
    arFontFamily: 'IBMPlexSansArabic_700Bold',
    fontSize: 28,
    lineHeight: 36,
    maxFontSizeMultiplier: 1.35,
  },
  screenTitle: {
    enFontFamily: 'Newsreader_600SemiBold',
    arFontFamily: 'IBMPlexSansArabic_600SemiBold',
    fontSize: 22,
    lineHeight: 30,
    maxFontSizeMultiplier: 1.25,
  },
  sectionTitle: {
    enFontFamily: 'Inter_600SemiBold',
    arFontFamily: 'IBMPlexSansArabic_600SemiBold',
    fontSize: 17,
    lineHeight: 24,
    maxFontSizeMultiplier: 1.35,
  },
  body: {
    enFontFamily: 'Inter_400Regular',
    arFontFamily: 'IBMPlexSansArabic_400Regular',
    fontSize: 16,
    lineHeight: 25,
    maxFontSizeMultiplier: 1.6,
  },
  bodyMedium: {
    enFontFamily: 'Inter_500Medium',
    arFontFamily: 'IBMPlexSansArabic_500Medium',
    fontSize: 16,
    lineHeight: 25,
    maxFontSizeMultiplier: 1.6,
  },
  subhead: {
    enFontFamily: 'Inter_400Regular',
    arFontFamily: 'IBMPlexSansArabic_400Regular',
    fontSize: 14,
    lineHeight: 21,
    maxFontSizeMultiplier: 1.5,
  },
  label: {
    enFontFamily: 'Inter_600SemiBold',
    arFontFamily: 'IBMPlexSansArabic_600SemiBold',
    fontSize: 14,
    lineHeight: 20,
    maxFontSizeMultiplier: 1.25,
  },
  caption: {
    enFontFamily: 'Inter_400Regular',
    arFontFamily: 'IBMPlexSansArabic_400Regular',
    fontSize: 12,
    lineHeight: 17,
    maxFontSizeMultiplier: 1.25,
  },
} as const satisfies Record<TypographyVariant, TypographySpec>;

export const systemFallbackTypography = {
  displayTitle: {
    fontWeight: '700',
    fontSize: 28,
    lineHeight: 36,
    maxFontSizeMultiplier: 1.35,
  },
  screenTitle: {
    fontWeight: '600',
    fontSize: 22,
    lineHeight: 30,
    maxFontSizeMultiplier: 1.25,
  },
  sectionTitle: {
    fontWeight: '600',
    fontSize: 17,
    lineHeight: 24,
    maxFontSizeMultiplier: 1.35,
  },
  body: {
    fontWeight: '400',
    fontSize: 16,
    lineHeight: 25,
    maxFontSizeMultiplier: 1.6,
  },
  bodyMedium: {
    fontWeight: '500',
    fontSize: 16,
    lineHeight: 25,
    maxFontSizeMultiplier: 1.6,
  },
  subhead: {
    fontWeight: '400',
    fontSize: 14,
    lineHeight: 21,
    maxFontSizeMultiplier: 1.5,
  },
  label: {
    fontWeight: '600',
    fontSize: 14,
    lineHeight: 20,
    maxFontSizeMultiplier: 1.25,
  },
  caption: {
    fontWeight: '400',
    fontSize: 12,
    lineHeight: 17,
    maxFontSizeMultiplier: 1.25,
  },
} as const satisfies Record<TypographyVariant, SystemFallbackTypographySpec>;

export const ARABIC_SCRIPT_REGEX = /[\u0600-\u06FF]/;

export type TextScriptHint = 'auto' | 'en' | 'ar';

export interface ResolvedTextTypography {
  readonly fontFamily?: string;
  readonly fontWeight?: SystemFontWeight;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly maxFontSizeMultiplier: number;
}

export function resolveColorScheme(
  mode: ThemeMode,
  systemScheme: 'light' | 'dark' | null | undefined,
): ResolvedColorScheme {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  return systemScheme === 'dark' ? 'dark' : 'light';
}

export function resolvePalette(scheme: ResolvedColorScheme): SemanticColorPalette {
  return scheme === 'dark' ? darkPalette : lightPalette;
}

export function shouldUseArabicFont(
  language: SupportedUiLanguage,
  script: TextScriptHint,
  textSample: string,
): boolean {
  if (script === 'ar') {
    return true;
  }
  if (script === 'en') {
    return false;
  }
  if (language === 'ar') {
    return true;
  }
  return ARABIC_SCRIPT_REGEX.test(textSample);
}

/**
 * Resolves either static custom fontFamily (omitting fontWeight) when fonts are loaded,
 * or systemFallbackTypography (restoring numeric fontWeight) when font loading failed
 * or timed out past 3000ms.
 */
export function resolveTypographyStyle(params: {
  readonly variant: TypographyVariant;
  readonly language: SupportedUiLanguage;
  readonly script?: TextScriptHint;
  readonly textSample?: string;
  readonly fontsLoaded: boolean;
}): ResolvedTextTypography {
  const { variant, language, script = 'auto', textSample = '', fontsLoaded } = params;

  if (!fontsLoaded) {
    const fallback = systemFallbackTypography[variant];
    return {
      fontWeight: fallback.fontWeight,
      fontSize: fallback.fontSize,
      lineHeight: fallback.lineHeight,
      maxFontSizeMultiplier: fallback.maxFontSizeMultiplier,
    };
  }

  const spec = typography[variant];
  const useArabic = shouldUseArabicFont(language, script, textSample);

  return {
    fontFamily: useArabic ? spec.arFontFamily : spec.enFontFamily,
    fontSize: spec.fontSize,
    lineHeight: spec.lineHeight,
    maxFontSizeMultiplier: spec.maxFontSizeMultiplier,
  };
}
