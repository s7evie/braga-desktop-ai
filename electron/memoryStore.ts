import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MemoryCategory, MemoryFact } from '../src/types/assistant';

const MEMORY_FILENAME = 'memory-facts.json';
const MAX_MEMORY_FACTS = 120;

export function getMemoryFilePath(): string {
  try {
    return path.join(app.getPath('userData'), MEMORY_FILENAME);
  } catch {
    return path.join(process.cwd(), MEMORY_FILENAME);
  }
}

export function loadMemoryFacts(filePath = getMemoryFilePath()): MemoryFact[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MemoryFact =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as MemoryFact).id === 'string' &&
        typeof (item as MemoryFact).text === 'string'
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

function saveMemoryFacts(facts: MemoryFact[], filePath = getMemoryFilePath()): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(facts.slice(-MAX_MEMORY_FACTS), null, 2), 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    console.warn('Could not persist memory facts:', err);
  }
}

export function inferMemoryCategory(text: string): MemoryCategory {
  const lower = text.toLowerCase();
  if (/\b(prefer|favourite|favorite|like|love|hate|always|never|use|theme|voice|accent)\b/.test(lower)) {
    return 'preference';
  }
  if (/\b(project|repo|branch|code|app|braga|work|meeting|team|client|deadline)\b/.test(lower)) {
    return 'project';
  }
  if (/\b(live|edinburgh|scotland|family|wife|husband|partner|birthday|dog|cat|car|team|hearts|support)\b/.test(lower)) {
    return 'personal';
  }
  return 'general';
}

function normaliseFactKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function addMemoryFact(
  rawText: string,
  category?: MemoryCategory,
  filePath = getMemoryFilePath()
): MemoryFact | null {
  const cleaned = rawText
    .trim()
    .replace(/^that\s+/i, '')
    .replace(/[.?!]+$/g, '')
    .trim();
  if (cleaned.length < 3) return null;

  const facts = loadMemoryFacts(filePath);
  const normNew = normaliseFactKey(cleaned);
  const now = Date.now();

  const existingIdx = facts.findIndex((f) => normaliseFactKey(f.text) === normNew);
  if (existingIdx >= 0) {
    const updated: MemoryFact = {
      ...facts[existingIdx],
      text: cleaned,
      category: category || facts[existingIdx].category,
      updatedAt: now,
    };
    facts[existingIdx] = updated;
    saveMemoryFacts(facts, filePath);
    return updated;
  }

  const fact: MemoryFact = {
    id: `mem-${crypto.randomUUID().slice(0, 8)}`,
    text: cleaned,
    category: category || inferMemoryCategory(cleaned),
    createdAt: now,
    updatedAt: now,
  };
  facts.push(fact);
  saveMemoryFacts(facts, filePath);
  return fact;
}

export function deleteMemoryFactById(
  id: string,
  filePath = getMemoryFilePath()
): MemoryFact[] {
  const facts = loadMemoryFacts(filePath);
  const next = facts.filter((f) => f.id !== id);
  saveMemoryFacts(next, filePath);
  return next;
}

export function forgetMemoryByTopic(
  topic: string,
  filePath = getMemoryFilePath()
): { removed: MemoryFact[]; remaining: MemoryFact[] } {
  const terms = topic
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^(that|about|the|my|me|memory|fact|all)$/.test(t));

  const facts = loadMemoryFacts(filePath);
  if (terms.length === 0) {
    return { removed: [], remaining: facts };
  }

  const removed: MemoryFact[] = [];
  const remaining: MemoryFact[] = [];
  for (const fact of facts) {
    const hay = fact.text.toLowerCase();
    const matched = terms.every((t) => hay.includes(t)) ||
      (terms.length >= 2 && terms.filter((t) => hay.includes(t)).length >= Math.ceil(terms.length / 2));
    if (matched) {
      removed.push(fact);
    } else {
      remaining.push(fact);
    }
  }

  if (removed.length > 0) {
    saveMemoryFacts(remaining, filePath);
  }
  return { removed, remaining };
}

export function clearMemoryFacts(filePath = getMemoryFilePath()): void {
  saveMemoryFacts([], filePath);
}
