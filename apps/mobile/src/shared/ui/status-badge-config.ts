/**
 * WHY EXHAUSTIVE DOCUMENT_INGESTION_STATES MAPPING LIVES IN A PURE MODULE:
 * Using `Record<DocumentIngestionState, StatusBadgeSpec>` guarantees that adding or renaming
 * an ingestion state in `@ai-companion/shared` fails mobile typecheck until its semantic
 * color tokens, icon, and bilingual labels are updated. Keeping this config React-Native-free
 * allows Vitest to verify full 9-state coverage in Node (AC-6, AC-9).
 */
import type { DocumentIngestionState } from '@ai-companion/shared';
import type { SemanticColorPalette } from '@/core/theme/tokens';

export type StatusBadgeIconName =
  | 'UploadCloud'
  | 'Clock'
  | 'FileText'
  | 'Scissors'
  | 'Sparkles'
  | 'CheckCircle2'
  | 'AlertCircle'
  | 'Trash2'
  | 'Archive';

export interface StatusBadgeSpec {
  readonly inkToken: keyof SemanticColorPalette;
  readonly fillToken: keyof SemanticColorPalette;
  readonly iconName: StatusBadgeIconName;
  readonly active: boolean;
}

export const STATUS_BADGE_CONFIG = {
  uploaded: {
    inkToken: 'statusInfo',
    fillToken: 'statusInfoSoft',
    iconName: 'UploadCloud',
    active: false,
  },
  queued: {
    inkToken: 'statusInfo',
    fillToken: 'statusInfoSoft',
    iconName: 'Clock',
    active: false,
  },
  extracting: {
    inkToken: 'statusInfo',
    fillToken: 'statusInfoSoft',
    iconName: 'FileText',
    active: true,
  },
  chunking: {
    inkToken: 'statusInfo',
    fillToken: 'statusInfoSoft',
    iconName: 'Scissors',
    active: true,
  },
  embedding: {
    inkToken: 'statusInfo',
    fillToken: 'statusInfoSoft',
    iconName: 'Sparkles',
    active: true,
  },
  indexed: {
    inkToken: 'statusSuccess',
    fillToken: 'statusSuccessSoft',
    iconName: 'CheckCircle2',
    active: false,
  },
  failed: {
    inkToken: 'statusDanger',
    fillToken: 'statusDangerSoft',
    iconName: 'AlertCircle',
    active: false,
  },
  deleting: {
    inkToken: 'statusWarning',
    fillToken: 'statusWarningSoft',
    iconName: 'Trash2',
    active: true,
  },
  deleted: {
    inkToken: 'statusNeutral',
    fillToken: 'statusNeutralSoft',
    iconName: 'Archive',
    active: false,
  },
} as const satisfies Record<DocumentIngestionState, StatusBadgeSpec>;
