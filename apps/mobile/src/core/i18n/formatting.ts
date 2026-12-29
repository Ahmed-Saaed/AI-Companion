/**
 * WHY EXPLICIT WESTERN NUMERALS AND UNICODE BIDI ISOLATION:
 * Modern Arabic reading and technical apps display Latin digits (0-9) for page numbers,
 * citations, dates, and quotas so they remain scannable alongside English book titles.
 * Wrapping mixed-script substrings in Unicode Isolate characters prevents RTL punctuation
 * reordering bugs without hardcoding left/right layout hacks (AC-5).
 */
import type { SupportedUiLanguage } from '@ai-companion/shared';

export type DateFormatPreset = 'short' | 'medium';
export type BidiDirection = 'auto' | 'ltr' | 'rtl';

const FSI = '\u2068';
const LRI = '\u2066';
const RLI = '\u2067';
const PDI = '\u2069';

const EASTERN_ARABIC_DIGITS: Record<string, string> = {
  '\u0660': '0',
  '\u0661': '1',
  '\u0662': '2',
  '\u0663': '3',
  '\u0664': '4',
  '\u0665': '5',
  '\u0666': '6',
  '\u0667': '7',
  '\u0668': '8',
  '\u0669': '9',
  '\u06F0': '0',
  '\u06F1': '1',
  '\u06F2': '2',
  '\u06F3': '3',
  '\u06F4': '4',
  '\u06F5': '5',
  '\u06F6': '6',
  '\u06F7': '7',
  '\u06F8': '8',
  '\u06F9': '9',
};

function toWesternDigits(input: string): string {
  return input.replace(
    /[\u0660-\u0669\u06F0-\u06F9]/g,
    (digit) => EASTERN_ARABIC_DIGITS[digit] ?? digit,
  );
}

/**
 * Formats numbers using Western digits (0-9) in both English and Arabic.
 */
export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return toWesternDigits(new Intl.NumberFormat('en-US', options).format(value));
}

/**
 * Formats dates with localized month names and Western digits (`ar-EG-u-nu-latn` in Arabic).
 */
export function formatDate(
  value: Date | string | number,
  preset: DateFormatPreset,
  language: SupportedUiLanguage = 'en',
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const locale = language === 'ar' ? 'ar-EG-u-nu-latn' : 'en-US';
  const options: Intl.DateTimeFormatOptions =
    preset === 'short'
      ? { month: 'short', day: 'numeric' }
      : { year: 'numeric', month: 'short', day: 'numeric' };

  return toWesternDigits(new Intl.DateTimeFormat(locale, options).format(date));
}

/**
 * Wraps inline mixed-script text with Unicode BiDi isolation controls so embedded
 * English filenames, numbers, or Arabic book titles do not scramble surrounding punctuation.
 */
export function isolateBidi(text: string, dir: BidiDirection = 'auto'): string {
  if (text.length === 0) {
    return '';
  }
  if (dir === 'ltr') {
    return `${LRI}${text}${PDI}`;
  }
  if (dir === 'rtl') {
    return `${RLI}${text}${PDI}`;
  }
  return `${FSI}${text}${PDI}`;
}
