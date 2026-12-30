/**
 * WHY POLLING IS GATED ON BOTH hasActiveJobs AND APP FOREGROUND:
 * Polling every 2s forever would waste battery and data. The server computes `hasActiveJobs`
 * across the whole space (not just the loaded page), so a note on page 3 still keeps the list
 * live, and polling stops completely once nothing is processing or the app is backgrounded.
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

export const ACTIVE_POLL_INTERVAL_MS = 2000;

export function useIsAppForeground(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) =>
      setActive(next === 'active'),
    );
    return () => subscription.remove();
  }, []);
  return active;
}

export function formatDateTime(iso: string | null, language: 'en' | 'ar'): string {
  if (!iso) {
    return '';
  }
  // Western numerals in Arabic too, matching the app's number formatting decision.
  return new Date(iso).toLocaleString(language === 'ar' ? 'ar-u-nu-latn' : 'en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
