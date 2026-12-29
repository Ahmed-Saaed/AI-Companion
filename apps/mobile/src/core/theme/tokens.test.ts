import { describe, expect, it } from 'vitest';
import {
  darkPalette,
  lightPalette,
  resolveColorScheme,
  resolvePalette,
  resolveTypographyStyle,
  type SemanticColorPalette,
} from './tokens';

function hexToRelativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;

  const linearize = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexToRelativeLuminance(hexA);
  const l2 = hexToRelativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('theme tokens and WCAG AA contrast (AC-1, AC-2, AC-4)', () => {
  it('resolves color scheme for system, light, and dark modes', () => {
    expect(resolveColorScheme('system', 'dark')).toBe('dark');
    expect(resolveColorScheme('system', 'light')).toBe('light');
    expect(resolveColorScheme('system', null)).toBe('light');
    expect(resolveColorScheme('dark', 'light')).toBe('dark');
    expect(resolveColorScheme('light', 'dark')).toBe('light');

    expect(resolvePalette('light')).toBe(lightPalette);
    expect(resolvePalette('dark')).toBe(darkPalette);
  });

  it('meets WCAG AA contrast targets in both light and dark palettes', () => {
    const checkPalette = (palette: SemanticColorPalette) => {
      // Normal text (>= 4.5:1)
      expect(contrastRatio(palette.inkPrimary, palette.bgCanvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.inkPrimary, palette.bgSurface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.inkSecondary, palette.bgCanvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.inkMuted, palette.bgSubtle)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.accentOnPrimary, palette.accentPrimary)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(palette.statusInfo, palette.statusInfoSoft)).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.statusSuccess, palette.statusSuccessSoft),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.statusWarning, palette.statusWarningSoft),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(palette.statusDanger, palette.statusDangerSoft)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(
        contrastRatio(palette.statusNeutral, palette.statusNeutralSoft),
      ).toBeGreaterThanOrEqual(4.5);

      // UI controls & focused borders (>= 3.0:1)
      expect(contrastRatio(palette.borderStrong, palette.bgCanvas)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(palette.borderStrong, palette.bgSurface)).toBeGreaterThanOrEqual(3.0);
    };

    checkPalette(lightPalette);
    checkPalette(darkPalette);
  });

  it('omits fontWeight when custom fonts are loaded and restores numeric fontWeight on fallback', () => {
    const loadedEn = resolveTypographyStyle({
      variant: 'displayTitle',
      language: 'en',
      fontsLoaded: true,
    });
    expect(loadedEn.fontFamily).toBe('Newsreader_600SemiBold');
    expect(loadedEn.fontWeight).toBeUndefined();

    const fallbackEn = resolveTypographyStyle({
      variant: 'displayTitle',
      language: 'en',
      fontsLoaded: false,
    });
    expect(fallbackEn.fontFamily).toBeUndefined();
    expect(fallbackEn.fontWeight).toBe('700');
  });

  it('auto-selects IBM Plex Sans Arabic when an English screen renders Arabic characters', () => {
    const mixedOnEn = resolveTypographyStyle({
      variant: 'body',
      language: 'en',
      script: 'auto',
      textSample: 'Reading مقدمة ابن خلدون',
      fontsLoaded: true,
    });
    expect(mixedOnEn.fontFamily).toBe('IBMPlexSansArabic_400Regular');
    expect(mixedOnEn.fontWeight).toBeUndefined();
  });
});
