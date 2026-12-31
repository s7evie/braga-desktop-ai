import { describe, expect, it } from 'vitest';
import {
  extractBalancedJsonObject,
  repairTruncatedJson,
  safeParseModelJson,
  sanitizeLlmJson,
} from '../jsonParser';

describe('orchestrator/jsonParser', () => {
  it('strips both closed and truncated unclosed <think> blocks so CoT is never spoken', () => {
    const closed = safeParseModelJson(
      '<think>internal reasoning</think>{"transcript":"hi","spokenReply":"Hello.","actions":[]}',
      'hi',
      () => []
    );
    expect(closed.spokenReply).toBe('Hello.');

    const unclosed = safeParseModelJson(
      '<think>The user wants me to compute 2+2 and I am still thinking',
      '2+2',
      () => []
    );
    expect(unclosed.spokenReply).not.toContain('<think>');
    expect(unclosed.spokenReply).not.toContain('still thinking');
  });

  it('extracts balanced JSON object even when trailing prose contains braces', () => {
    const raw =
      'Here you go: {"transcript":"x","spokenReply":"Done.","actions":[]} Note: use {a} syntax.';
    expect(extractBalancedJsonObject(raw)).toBe(
      '{"transcript":"x","spokenReply":"Done.","actions":[]}'
    );
  });

  it('sanitises raw newlines inside strings and trailing commas', () => {
    const bad = '{"spokenReply":"Line 1\nLine 2","actions":[],}';
    const fixed = JSON.parse(sanitizeLlmJson(bad)) as { spokenReply: string; actions: unknown[] };
    expect(fixed.spokenReply).toBe('Line 1\nLine 2');
    expect(fixed.actions).toEqual([]);
  });

  it('repairs truncated JSON including open string literals', () => {
    const truncated = '{"transcript":"note","spokenReply":"Opening notes","actions":[{"action":"spawn_window","title":"Friday';
    const repaired = JSON.parse(repairTruncatedJson(truncated)) as {
      spokenReply: string;
      actions: Array<{ action: string; title: string }>;
    };
    expect(repaired.spokenReply).toBe('Opening notes');
    expect(repaired.actions[0].title).toBe('Friday');
  });
});
