import { describe, expect, it } from 'vitest';
import {
  clearAllQuickNoteDrafts,
  quickNoteDraftKey,
  readQuickNoteDraft,
  writeQuickNoteDraft,
  type DraftKvAdapter,
} from './quick-note-draft';

function memoryAdapter(): DraftKvAdapter & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItemSync: (key) => store.get(key) ?? null,
    setItemSync: (key, value) => void store.set(key, value),
    removeItemSync: (key) => store.delete(key),
    getAllKeysSync: () => [...store.keys()],
  };
}

describe('quick note drafts', () => {
  it('scopes drafts per user and space', () => {
    const kv = memoryAdapter();
    writeQuickNoteDraft('u1', 's1', { title: 'A', content: 'body' }, kv);
    expect(readQuickNoteDraft('u1', 's1', kv)).toEqual({ title: 'A', content: 'body' });
    expect(readQuickNoteDraft('u2', 's1', kv)).toBeNull();
    expect(readQuickNoteDraft('u1', 's2', kv)).toBeNull();
  });

  it('removes the key when both fields are empty and tolerates corrupt JSON', () => {
    const kv = memoryAdapter();
    writeQuickNoteDraft('u1', 's1', { title: 'A', content: '' }, kv);
    writeQuickNoteDraft('u1', 's1', { title: '', content: '' }, kv);
    expect(kv.store.size).toBe(0);
    kv.store.set(quickNoteDraftKey('u1', 's1'), '{not json');
    expect(readQuickNoteDraft('u1', 's1', kv)).toBeNull();
  });

  it('wipes every draft on session end but keeps unrelated preferences', () => {
    const kv = memoryAdapter();
    writeQuickNoteDraft('u1', 's1', { title: 'A', content: 'x' }, kv);
    writeQuickNoteDraft('u2', 's9', { title: 'B', content: 'y' }, kv);
    kv.store.set('ui.language', 'ar');
    clearAllQuickNoteDrafts(kv);
    expect([...kv.store.keys()]).toEqual(['ui.language']);
  });
});
