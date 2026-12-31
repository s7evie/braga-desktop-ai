// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addItemsToList,
  clearNamedList,
  getListByName,
  splitListItems,
  syncListItemsFromNotes,
  updateListItemState,
} from '../listsStore';
import { buildWhisperPrompt, resolveWhisperPaths } from '../localStt';
import {
  addMemoryFact,
  clearMemoryFacts,
  deleteMemoryFactById,
  forgetMemoryByTopic,
  loadMemoryFacts,
} from '../memoryStore';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
  },
}));

const tempDirs: string[] = [];
function makeTmpFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'braga-w1-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

describe('Wave 1 — Persistent Long-Term Memory (BR-07)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('persists, deduplicates, categorises, searches/forgets, and deletes memory facts', () => {
    const file = makeTmpFile('memory-facts.json');
    expect(loadMemoryFacts(file)).toEqual([]);

    const f1 = addMemoryFact('that my favourite football team is Hearts.', undefined, file);
    expect(f1?.text).toBe('my favourite football team is Hearts');
    expect(f1?.category).toBe('preference');

    // Duplicate fact updates in place rather than creating a second entry
    addMemoryFact('My favourite football team is Hearts', undefined, file);
    expect(loadMemoryFacts(file)).toHaveLength(1);

    const f2 = addMemoryFact('I live in Edinburgh', undefined, file);
    expect(f2?.category).toBe('personal');
    expect(loadMemoryFacts(file)).toHaveLength(2);

    // Topic forget removes Hearts but keeps Edinburgh
    const { removed, remaining } = forgetMemoryByTopic('Hearts', file);
    expect(removed).toHaveLength(1);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].text).toBe('I live in Edinburgh');

    // Delete by ID and clear
    deleteMemoryFactById(remaining[0].id, file);
    expect(loadMemoryFacts(file)).toEqual([]);

    addMemoryFact('Working on Braga Desktop AI', undefined, file);
    clearMemoryFacts(file);
    expect(loadMemoryFacts(file)).toEqual([]);
  });
});

describe('Wave 1 — Persistent Named Lists (BR-20)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('splits spoken items, persists across loads, checks off/removes items, and syncs edits from Notes', () => {
    const file = makeTmpFile('lists.json');

    expect(splitListItems('some oat milk, coffee, and eggs')).toEqual([
      'oat milk',
      'coffee',
      'eggs',
    ]);

    const { list, added } = addItemsToList('shopping', ['oat milk', 'coffee', 'eggs'], file);
    expect(list.id).toBe('shopping');
    expect(list.name).toBe('Shopping List');
    expect(added).toEqual(['Oat milk', 'Coffee', 'Eggs']);

    // Check off coffee
    const checked = updateListItemState('shopping', 'coffee', 'check', file);
    expect(checked.matched).toEqual(['Coffee']);
    expect(getListByName('shopping', file)?.items.find((i) => i.text === 'Coffee')?.checked).toBe(
      true
    );

    // Remove eggs
    const removed = updateListItemState('shopping', 'eggs', 'remove', file);
    expect(removed.matched).toEqual(['Eggs']);
    expect(getListByName('shopping', file)?.items).toHaveLength(2);

    // Sync from Notes window
    syncListItemsFromNotes(
      'shopping',
      'Shopping List',
      [{ id: 'n1', text: 'Bread', checked: false, isTask: true }],
      file
    );
    expect(getListByName('shopping', file)?.items[0].text).toBe('Bread');

    clearNamedList('shopping', file);
    expect(getListByName('shopping', file)?.items).toEqual([]);
  });
});

describe('Wave 1 — Whisper large-v3-turbo & Custom Vocabulary (BR-03)', () => {
  it('prefers downloaded ggml-large-v3-turbo-q5_0.bin and appends custom vocabulary to Whisper prompt', () => {
    const baseDir = path.resolve(__dirname, '..');
    const paths = resolveWhisperPaths(baseDir);
    expect(paths).not.toBeNull();
    expect(paths?.model).toContain('ggml-large-v3-turbo-q5_0.bin');

    const prompt = buildWhisperPrompt('Amandaland, Claudio Braga, Tynecastle');
    expect(prompt).toContain('Amandaland');
    expect(prompt).toContain('Claudio Braga');
  });
});
