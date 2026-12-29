import type { SupportedUiLanguage } from '@ai-companion/shared';

export function isRtlLanguage(language: SupportedUiLanguage): boolean {
  return language === 'ar';
}
