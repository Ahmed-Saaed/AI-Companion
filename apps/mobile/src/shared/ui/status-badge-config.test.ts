import { describe, expect, it } from 'vitest';
import { DOCUMENT_INGESTION_STATES } from '@ai-companion/shared';
import { createI18nInstance } from '@/core/i18n';
import { darkPalette, lightPalette } from '@/core/theme/tokens';
import { STATUS_BADGE_CONFIG } from './status-badge-config';

describe('StatusBadge exhaustive ingestion state mapping (AC-6, AC-9)', () => {
  it('covers all 9 DOCUMENT_INGESTION_STATES with valid light/dark tokens and bilingual labels', () => {
    const enI18n = createI18nInstance('en');
    const arI18n = createI18nInstance('ar');

    expect(Object.keys(STATUS_BADGE_CONFIG).sort()).toEqual([...DOCUMENT_INGESTION_STATES].sort());

    for (const state of DOCUMENT_INGESTION_STATES) {
      const spec = STATUS_BADGE_CONFIG[state];
      expect(lightPalette[spec.inkToken]).toBeTruthy();
      expect(lightPalette[spec.fillToken]).toBeTruthy();
      expect(darkPalette[spec.inkToken]).toBeTruthy();
      expect(darkPalette[spec.fillToken]).toBeTruthy();

      const enLabel = enI18n.t(`states:ingestion.${state}`);
      const arLabel = arI18n.t(`states:ingestion.${state}`);
      expect(enLabel.length).toBeGreaterThan(0);
      expect(arLabel.length).toBeGreaterThan(0);
      expect(enLabel).not.toBe(`ingestion.${state}`);
      expect(arLabel).not.toBe(`ingestion.${state}`);
    }
  });
});
