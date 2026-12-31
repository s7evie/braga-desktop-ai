import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BragaList, NoteItem } from '../src/types/assistant';

const LISTS_FILENAME = 'lists.json';

export function getListsFilePath(): string {
  try {
    return path.join(app.getPath('userData'), LISTS_FILENAME);
  } catch {
    return path.join(process.cwd(), LISTS_FILENAME);
  }
}

export function normaliseListId(rawName: string): string {
  const clean = rawName
    .trim()
    .toLowerCase()
    .replace(/\blist\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'general';
}

export function formatListDisplayName(rawName: string): string {
  const clean = rawName
    .trim()
    .replace(/\blist\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return 'General List';
  const titled = clean
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''))
    .join(' ');
  return `${titled} List`;
}

export function loadLists(filePath = getListsFilePath()): BragaList[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (l): l is BragaList =>
        Boolean(l) &&
        typeof l === 'object' &&
        typeof (l as BragaList).id === 'string' &&
        Array.isArray((l as BragaList).items)
    );
  } catch {
    try {
      fs.copyFileSync(filePath, `${filePath}.corrupt-${Date.now()}.bak`);
    } catch {
      // Ignore backup error
    }
    return [];
  }
}

function saveLists(lists: BragaList[], filePath = getListsFilePath()): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(lists, null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn('Could not persist lists:', err);
  }
}

export function getListByName(
  listName: string,
  filePath = getListsFilePath()
): BragaList | null {
  const id = normaliseListId(listName);
  const lists = loadLists(filePath);
  return lists.find((l) => l.id === id) || null;
}

/**
 * Splits spoken list items like "oat milk, coffee, and eggs" into clean discrete items.
 */
export function splitListItems(rawItemsText: string): string[] {
  return rawItemsText
    .split(/(?:\s*,\s*(?:and\s+)?|\s+and\s+)/i)
    .map((part) =>
      part
        .trim()
        .replace(/^(?:and|some|a|an|the)\s+/i, '')
        .replace(/[.?!]+$/g, '')
        .trim()
    )
    .filter((item) => item.length >= 2);
}

export function addItemsToList(
  listName: string,
  rawItems: string[],
  filePath = getListsFilePath()
): { list: BragaList; added: string[] } {
  const id = normaliseListId(listName);
  const lists = loadLists(filePath);
  const now = Date.now();
  let list = lists.find((l) => l.id === id);

  if (!list) {
    list = {
      id,
      name: formatListDisplayName(listName),
      items: [],
      updatedAt: now,
    };
    lists.push(list);
  }

  const existingLower = new Set(list.items.map((i) => i.text.toLowerCase()));
  const added: string[] = [];

  for (const text of rawItems) {
    const clean = text.trim();
    if (!clean) continue;
    if (existingLower.has(clean.toLowerCase())) {
      // If item was previously checked off, uncheck it cleanly
      const prev = list.items.find((i) => i.text.toLowerCase() === clean.toLowerCase());
      if (prev && prev.checked) {
        prev.checked = false;
        added.push(clean);
      }
      continue;
    }
    const entry: NoteItem = {
      id: `item-${crypto.randomUUID().slice(0, 8)}`,
      text: clean[0].toUpperCase() + clean.slice(1),
      checked: false,
      isTask: true,
    };
    list.items.push(entry);
    existingLower.add(clean.toLowerCase());
    added.push(entry.text);
  }

  list.updatedAt = now;
  saveLists(lists, filePath);
  return { list, added };
}

export function updateListItemState(
  listName: string,
  itemQuery: string,
  mode: 'check' | 'remove',
  filePath = getListsFilePath()
): { list: BragaList | null; matched: string[] } {
  const id = normaliseListId(listName);
  const lists = loadLists(filePath);
  const list = lists.find((l) => l.id === id);
  if (!list) return { list: null, matched: [] };

  const needle = itemQuery.trim().toLowerCase();
  const matched: string[] = [];

  if (mode === 'remove') {
    list.items = list.items.filter((it) => {
      const hit = it.text.toLowerCase().includes(needle);
      if (hit) matched.push(it.text);
      return !hit;
    });
  } else {
    for (const it of list.items) {
      if (it.text.toLowerCase().includes(needle) && !it.checked) {
        it.checked = true;
        matched.push(it.text);
      }
    }
  }

  if (matched.length > 0) {
    list.updatedAt = Date.now();
    saveLists(lists, filePath);
  }
  return { list, matched };
}

export function syncListItemsFromNotes(
  listId: string,
  title: string,
  items: NoteItem[],
  filePath = getListsFilePath()
): BragaList {
  const lists = loadLists(filePath);
  const now = Date.now();
  const idx = lists.findIndex((l) => l.id === listId);
  const updated: BragaList = {
    id: listId,
    name: idx >= 0 ? lists[idx].name : title || formatListDisplayName(listId),
    items,
    updatedAt: now,
  };
  if (idx >= 0) {
    lists[idx] = updated;
  } else {
    lists.push(updated);
  }
  saveLists(lists, filePath);
  return updated;
}

export function clearNamedList(
  listName: string,
  filePath = getListsFilePath()
): BragaList | null {
  const id = normaliseListId(listName);
  const lists = loadLists(filePath);
  const list = lists.find((l) => l.id === id);
  if (!list) return null;
  list.items = [];
  list.updatedAt = Date.now();
  saveLists(lists, filePath);
  return list;
}
