import type { ToolActionInstruction } from '../../types/assistant';

/**
 * Extracts the first balanced top-level JSON object from a string, ignoring braces
 * inside string literals so trailing prose with `{...}` never breaks parsing.
 */
export function extractBalancedJsonObject(input: string): string {
  const start = input.indexOf('{');
  if (start < 0) return input;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return input.slice(start, i + 1);
      }
    }
  }
  return input.slice(start);
}

/**
 * Repairs minor JSON truncation (closing an open string literal if needed and
 * appending missing closing brackets/braces) so structured window actions recover cleanly.
 */
export function repairTruncatedJson(input: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if ((ch === '}' || ch === ']') && stack.length > 0 && stack[stack.length - 1] === ch) {
      stack.pop();
    }
  }
  if (stack.length === 0 || stack.length > 8) return input;
  const closed = inString ? `${input}"` : input;
  // Drop dangling comma or trailing incomplete colon/key fragment before closing containers
  const trimmed = closed.replace(/,\s*$/, '').replace(/,\s*"[^"]*"\s*:\s*$/, '');
  const suffix = stack.reverse().join('');
  return trimmed + suffix;
}

/**
 * Escapes unescaped control characters (raw newlines/tabs) inside JSON string literals
 * and strips trailing commas before closing brackets — two common local-LLM JSON slips.
 */
export function sanitizeLlmJson(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString) {
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
    }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export interface ParsedModelEnvelope {
  transcript: string;
  spokenReply: string;
  actions: ToolActionInstruction[];
  ignored?: boolean;
}

export function safeParseModelJson(
  raw: string,
  fallbackTranscript: string,
  normalizeActions: (rawActions: unknown) => ToolActionInstruction[]
): ParsedModelEnvelope {
  // Strip both closed <think>...</think> and truncated unclosed <think>... reasoning blocks so CoT is never spoken aloud
  const withoutThink = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();

  let cleaned = withoutThink
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  if (cleaned.includes('{')) {
    cleaned = extractBalancedJsonObject(cleaned);
  }

  const parseCandidate = (candidate: string) =>
    JSON.parse(candidate) as {
      transcript?: string;
      spokenReply?: string;
      actions?: unknown;
      ignored?: boolean;
    };

  let parsed: {
    transcript?: string;
    spokenReply?: string;
    actions?: unknown;
    ignored?: boolean;
  } | null = null;

  try {
    parsed = parseCandidate(cleaned);
  } catch {
    const sanitized = sanitizeLlmJson(cleaned);
    try {
      parsed = parseCandidate(sanitized);
    } catch {
      if (sanitized.startsWith('{')) {
        try {
          parsed = parseCandidate(repairTruncatedJson(sanitized));
        } catch {
          parsed = null;
        }
      }
    }
  }

  if (parsed) {
    return {
      transcript: parsed.transcript || fallbackTranscript || 'Voice query',
      spokenReply: parsed.ignored
        ? ''
        : parsed.spokenReply || 'Here is what I prepared for you.',
      actions: normalizeActions(parsed.actions),
      ignored: Boolean(parsed.ignored),
    };
  }

  // Never speak raw JSON aloud if parsing still failed — try extracting spokenReply cleanly
  const spokenMatch = cleaned.match(/"spokenReply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (spokenMatch?.[1]) {
    const unescaped = spokenMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ').trim();
    return {
      transcript: fallbackTranscript || 'Voice query',
      spokenReply: unescaped || 'Here is what I prepared for you.',
      actions: [],
      ignored: false,
    };
  }

  // Graceful fallback if a local model replied in plain natural text instead of JSON
  const plain = withoutThink.replace(/\s+/g, ' ').trim();
  const safePlain = plain.startsWith('{') ? 'Done.' : plain;
  return {
    transcript: fallbackTranscript || 'Voice query',
    spokenReply: safePlain || 'Here is what I prepared for you.',
    actions: [],
    ignored: false,
  };
}
