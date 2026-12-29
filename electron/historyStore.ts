import { app } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { TranscriptLogEntry } from '../src/types/assistant';

const HISTORY_FILENAME = 'transcript-history.jsonl';
const UAT_EVENTS_FILENAME = 'uat-events.jsonl';
const MAX_STORED_ENTRIES = 500;

export interface UatEventEntry {
  timestamp: number;
  category: 'window' | 'webview' | 'system' | 'error';
  event: string;
  details?: Record<string, unknown>;
}

export function getHistoryFilePath(): string {
  return path.join(app.getPath('userData'), HISTORY_FILENAME);
}

export function getUatEventsFilePath(): string {
  return path.join(app.getPath('userData'), UAT_EVENTS_FILENAME);
}

export function appendUatEvent(
  category: UatEventEntry['category'],
  event: string,
  details?: Record<string, unknown>
): UatEventEntry {
  const entry: UatEventEntry = {
    timestamp: Date.now(),
    category,
    event,
    ...(details ? { details } : {}),
  };

  try {
    const filePath = getUatEventsFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf-8');
    const stat = fs.statSync(filePath);
    if (stat.size > 512 * 1024) {
      const trimmed = loadUatEvents(MAX_STORED_ENTRIES);
      fs.writeFileSync(
        filePath,
        `${trimmed.map((item) => JSON.stringify(item)).join('\n')}\n`,
        'utf-8'
      );
    }
  } catch {
    // Never block UX on diagnostic logging
  }
  return entry;
}

export function loadUatEvents(limit = 200): UatEventEntry[] {
  const filePath = getUatEventsFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const lines = fs
      .readFileSync(filePath, 'utf-8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    const out: UatEventEntry[] = [];
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Partial<UatEventEntry>;
        if (
          typeof parsed.timestamp === 'number' &&
          typeof parsed.category === 'string' &&
          typeof parsed.event === 'string'
        ) {
          out.push(parsed as UatEventEntry);
        }
      } catch {
        // Ignore malformed line
      }
    }
    return limit > 0 && out.length > limit ? out.slice(out.length - limit) : out;
  } catch {
    return [];
  }
}

export function clearUatEvents(): void {
  try {
    const filePath = getUatEventsFilePath();
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore
  }
}

export function loadTranscriptHistory(limit = 200): TranscriptLogEntry[] {
  const filePath = getHistoryFilePath();
  if (!fs.existsSync(filePath)) return [];

  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const entries: TranscriptLogEntry[] = [];
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Partial<TranscriptLogEntry>;
        if (
          typeof parsed.transcript === 'string' &&
          typeof parsed.timestamp === 'number' &&
          (parsed.kind === 'exchange' || parsed.kind === 'wake_ignored')
        ) {
          entries.push({
            id: typeof parsed.id === 'string' ? parsed.id : `log-${parsed.timestamp}`,
            timestamp: parsed.timestamp,
            kind: parsed.kind,
            transcript: parsed.transcript,
            spokenReply: parsed.spokenReply,
            providerUsed: parsed.providerUsed,
            latencyMs: parsed.latencyMs,
            actionsSummary: Array.isArray(parsed.actionsSummary)
              ? parsed.actionsSummary
              : undefined,
            error: parsed.error,
          });
        }
      } catch {
        // Ignore individual malformed JSONL lines cleanly
      }
    }
    return limit > 0 && entries.length > limit
      ? entries.slice(entries.length - limit)
      : entries;
  } catch {
    return [];
  }
}

export function appendTranscriptEntry(
  input: Omit<TranscriptLogEntry, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: number;
  }
): TranscriptLogEntry {
  const entry: TranscriptLogEntry = {
    id: input.id || `log-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: input.timestamp ?? Date.now(),
    kind: input.kind,
    transcript: input.transcript,
    ...(input.spokenReply ? { spokenReply: input.spokenReply } : {}),
    ...(input.providerUsed ? { providerUsed: input.providerUsed } : {}),
    ...(typeof input.latencyMs === 'number' ? { latencyMs: input.latencyMs } : {}),
    ...(input.actionsSummary && input.actionsSummary.length > 0
      ? { actionsSummary: input.actionsSummary }
      : {}),
    ...(input.error ? { error: input.error } : {}),
  };

  try {
    const filePath = getHistoryFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf-8');

    // Keep the log file bounded if it grows very large
    const stat = fs.statSync(filePath);
    if (stat.size > 512 * 1024) {
      const trimmed = loadTranscriptHistory(MAX_STORED_ENTRIES);
      fs.writeFileSync(
        filePath,
        `${trimmed.map((item) => JSON.stringify(item)).join('\n')}\n`,
        'utf-8'
      );
    }
  } catch (err) {
    console.warn('Failed to append Braga transcript history:', err);
  }

  return entry;
}

export function clearTranscriptHistory(): void {
  try {
    const filePath = getHistoryFilePath();
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn('Failed to clear Braga transcript history:', err);
  }
}
