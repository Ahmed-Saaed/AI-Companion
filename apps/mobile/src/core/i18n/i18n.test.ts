import { describe, expect, it, vi } from 'vitest';
import { createI18nInstance, setAppLanguage } from './i18n';
import { formatDate, formatNumber, isolateBidi } from './formatting';
import type { KvStoreAdapter } from '@/core/storage/preferences-store';

describe('bilingual i18next engine, Arabic plurals, Western digits, and BiDi isolation (AC-3, AC-5)', () => {
  it('renders distinct Arabic six-form CLDR plurals for 0, 1, 2, 5, 15, and 100 pages', () => {
    const instance = createI18nInstance('ar');

    expect(instance.t('counts.pages', { count: 0 })).toBe('لا توجد صفحات');
    expect(instance.t('counts.pages', { count: 1 })).toBe('صفحة واحدة');
    expect(instance.t('counts.pages', { count: 2 })).toBe('صفحتان');
    expect(instance.t('counts.pages', { count: 5 })).toBe('5 صفحات');
    expect(instance.t('counts.pages', { count: 15 })).toBe('15 صفحة');
    expect(instance.t('counts.pages', { count: 100 })).toBe('100 صفحة');
  });

  it('formats numbers and dates with Western digits (0-9) in both English and Arabic', () => {
    expect(formatNumber(1536)).toBe('1,536');

    const date = new Date('2026-12-29T12:00:00Z');
    const enShort = formatDate(date, 'short', 'en');
    const enMedium = formatDate(date, 'medium', 'en');
    const arShort = formatDate(date, 'short', 'ar');
    const arMedium = formatDate(date, 'medium', 'ar');

    expect(enShort).toContain('29');
    expect(enMedium).toContain('2026');
    expect(arShort).toMatch(/[0-9]/);
    expect(arMedium).toContain('2026');
    // Must never contain Eastern Arabic-Indic digits
    expect(arShort).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
    expect(arMedium).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
  });

  it('wraps mixed-script strings with Unicode isolate characters', () => {
    expect(isolateBidi('book.pdf')).toBe('\u2068book.pdf\u2069');
    expect(isolateBidi('book.pdf', 'ltr')).toBe('\u2066book.pdf\u2069');
    expect(isolateBidi('كتاب', 'rtl')).toBe('\u2067كتاب\u2069');
    expect(isolateBidi('')).toBe('');
  });

  it('updates i18next, persists ui.language, and syncs I18nManager on setAppLanguage', async () => {
    const instance = createI18nInstance('en');
    const saved = new Map<string, string>();
    const kvStore: KvStoreAdapter = {
      getItemSync: (key) => saved.get(key) ?? null,
      setItemSync: (key, value) => {
        saved.set(key, value);
      },
    };
    const rtlAdapter = {
      allowRTL: vi.fn(),
      forceRTL: vi.fn(),
    };

    await setAppLanguage('ar', { instance, kvStore, rtlAdapter });

    expect(instance.language).toBe('ar');
    expect(saved.get('ui.language')).toBe('ar');
    expect(rtlAdapter.allowRTL).toHaveBeenCalledWith(true);
    expect(rtlAdapter.forceRTL).toHaveBeenCalledWith(true);

    await setAppLanguage('en', { instance, kvStore, rtlAdapter });

    expect(instance.language).toBe('en');
    expect(saved.get('ui.language')).toBe('en');
    expect(rtlAdapter.forceRTL).toHaveBeenCalledWith(false);
  });
});
