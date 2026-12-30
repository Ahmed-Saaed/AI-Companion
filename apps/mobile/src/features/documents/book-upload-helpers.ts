import { SYSTEM_LIMITS, type SupportedSourceFormat } from '@ai-companion/shared';

export function formatFromFilename(name: string): SupportedSourceFormat | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith('.pdf')) {
    return 'pdf';
  }
  if (lower.endsWith('.epub')) {
    return 'epub';
  }
  if (lower.endsWith('.md')) {
    return 'md';
  }
  if (lower.endsWith('.txt')) {
    return 'txt';
  }
  return null;
}

export function trimFilenamePreservingExtension(
  rawName: string,
  format: SupportedSourceFormat,
): string {
  const trimmed = rawName.trim();
  if (trimmed.length <= SYSTEM_LIMITS.maxNoteFilenameLength) {
    return trimmed;
  }
  const ext = `.${format}`;
  const stemBudget = SYSTEM_LIMITS.maxNoteFilenameLength - ext.length;
  const stem = trimmed.slice(0, trimmed.length - ext.length);
  return `${Array.from(stem).slice(0, stemBudget).join('').trim()}${ext}`;
}
