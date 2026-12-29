/**
 * WHY EXACTLY EIGHT STATIC FONT FACES:
 * Spec 0003 caps bundled font assets to ~1.2-2.0 MB for Android mid-range devices while
 * delivering Newsreader for English editorial display, Inter for crisp Latin UI/body,
 * and IBM Plex Sans Arabic for high-legibility Arabic reading. Each static face maps to
 * an exact `fontFamily` token without synthetic `fontWeight` (AC-4).
 */
import { Newsreader_600SemiBold } from '@expo-google-fonts/newsreader';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import {
  IBMPlexSansArabic_400Regular,
  IBMPlexSansArabic_500Medium,
  IBMPlexSansArabic_600SemiBold,
  IBMPlexSansArabic_700Bold,
} from '@expo-google-fonts/ibm-plex-sans-arabic';

export const EDITORIAL_FONTS = {
  Newsreader_600SemiBold,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  IBMPlexSansArabic_400Regular,
  IBMPlexSansArabic_500Medium,
  IBMPlexSansArabic_600SemiBold,
  IBMPlexSansArabic_700Bold,
} as const;

export const FONT_LOAD_TIMEOUT_MS = 3000;
