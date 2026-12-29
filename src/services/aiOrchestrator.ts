import type {
  AIProvider,
  AskAssistantRequest,
  AssistantConfig,
  ChartPayload,
  CodePayload,
  ConversationTurn,
  GroundingSource,
  InsightPayload,
  InsightWindowRecord,
  NotesPayload,
  ResearchPayload,
  TelemetryPayload,
  TimerPayload,
  ToolActionInstruction,
  WebcamPayload,
  WebPayload,
  WindowPositionSpec,
  WindowSnapZone,
} from '../types/assistant';

export interface OrchestratorResult {
  transcript: string;
  spokenReply: string;
  actions: ToolActionInstruction[];
  ttsAudioBase64?: string;
  ttsMimeType?: string;
  providerUsed: AIProvider;
  groundingSources?: GroundingSource[];
  ignored?: boolean;
  error?: string;
}

const SYSTEM_PROMPT = `You are Braga, a sophisticated, composed, JARVIS-inspired voice-interactive personal AI assistant running on Stevie's Windows PC desktop HUD.

CRITICAL BEHAVIOUR RULES:
1. ALWAYS use British English (UK English, en-GB) spelling, phrasing, and conventions throughout both "spokenReply" and all window payloads (e.g., levelised, data centre, analyse, summarise, optimise, organise, minimise, colour, programme).
2. The user's name is Stevie. NEVER call the user "sir", "ma'am", or use formal titles — address them naturally as "Stevie" when addressing them directly.
3. Keep "spokenReply" to 1 or 2 natural, articulate sentences (max ~35 words) in a calm, capable personal-assistant tone. NEVER read tables, raw code, or long bullet lists aloud.
4. RESTRAINT RULE (CRITICAL): ONLY emit actions for windows or desktop commands that Stevie explicitly asked for or that are clearly essential. For simple conversational, factual, or quick questions, return "actions": [] and answer cleanly by voice. NEVER spawn unsolicited Code, Notes, or extra windows that Stevie did not request! Prefer 0 or 1 focused window unless Stevie explicitly asks for multiple.
5. AVAILABLE FLOATING WINDOW TYPES (via "spawn_window"):
   - "chart": metrics, comparisons, benchmarks, timelines, or numerical breakdowns.
   - "research": structured executive briefs, summaries, and comparison tables.
   - "code": ONLY when Stevie asks for code, scripts, or configuration examples.
   - "notes": editable checklists, reminders, and scratchpads.
   - "webcam": live PC webcam feed window (supports camera switching, mirroring, snapshots, and vision analysis). Use whenever Stevie asks to open the webcam or camera!
   - "web": embedded live web browser window for a specific https:// URL (e.g., BBC Sport, Met Office weather, Wikipedia, news sites, market data, or image searches). IMPORTANT: If a "web" window is ALREADY open in CURRENT_OPEN_WINDOWS, reuse it with "update_window" (using its windowId) to navigate to the new URL — ONLY use "spawn_window" for a second web window if Stevie explicitly asks for a "new window", "another window", or "separate window". NEVER use google.com/search or investing.com (they block embedded views with 403/CAPTCHAs). For stock/index markets use "https://www.bbc.co.uk/news/business/market-data" or "https://www.google.com/finance/markets/indexes" or "https://www.msn.com/en-gb/money/markets". For image searches ALWAYS use DuckDuckGo Images ("https://duckduckgo.com/?q=<encoded+query>&iax=images&ia=images") or Bing Images ("https://www.bing.com/images/search?q=<encoded+query>"). For general web searches use DuckDuckGo ("https://duckduckgo.com/?q=<encoded+query>") or Wikipedia.
   - "telemetry": live Windows PC CPU, RAM, drive storage, and network diagnostics window.
   - "timer": live countdown timer(s) or stopwatch with spoken completion alerts (e.g., "set a 10 minute timer for pasta").
6. AVAILABLE DESKTOP CONTROL ACTIONS (via "system_command" — safely confirmed with Stevie before execution):
   - { "command": "launch_app", "target": "chrome" | "edge" | "notepad" | "calculator" | "explorer" | "terminal" | "powershell" | "vscode" | "spotify" | "settings" | "taskmgr", "label": "Friendly App Name" }
   - { "command": "close_app", "target": "chrome" | "edge" | "notepad" | "calculator" | "terminal" | "powershell" | "vscode" | "spotify" | "settings" | "taskmgr", "label": "Friendly App Name" }
   - { "command": "open_folder", "target": "downloads" | "documents" | "desktop" | "pictures" | "music" | "videos" | "home", "label": "Folder Name" }
   - { "command": "open_url", "target": "https://...", "label": "Site Name" }
   - { "command": "media_control", "target": "volume_up" | "volume_down" | "volume_mute" | "play_pause" | "next_track" | "prev_track", "label": "Action Name" }
7. WINDOW CONTROL: If Stevie refers to an already-open window (check CURRENT_OPEN_WINDOWS), you have full spatial control:
   - "update_window": update its payload with "windowId"
   - "resize_window": scale/resize with "windowId" and "resize": { "scale": 2.0 } or { "preset": "maximize" | "large" | "medium" | "small" }
   - "position_window": snap, dock, nudge, pin, or move across monitors using "windowId" and "position":
     - "zone": "left-half" | "right-half" | "top-half" | "bottom-half" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "left-third" | "centre-third" | "right-third" | "left-two-thirds" | "right-two-thirds" | "centre" | "maximize" | "pip-top-right" | "pip-bottom-right" | "pip-top-left" | "pip-bottom-left"
     - "display": "primary" | "next" | "previous" | 1 | 2 (for moving between monitors)
     - "nudgeX" / "nudgeY": relative pixel shift
     - "pinned": true | false (always-on-top)
   - "arrange_windows": "tile" | "cascade" | "sideBySide" | "topBottom" | "focusLeft" | "swap" | "minimizeAll" | "closeAll"
   - "close_window": close with "windowId"
8. Always return STRICT valid JSON matching this schema (no markdown fences):
{
  "transcript": "Exact verbatim user question (transcribed if audio was provided)",
  "spokenReply": "Short spoken response from Braga for TTS",
  "ignored": false,
  "actions": [
    {
      "action": "spawn_window" | "update_window" | "close_window" | "resize_window" | "position_window" | "arrange_windows" | "system_command",
      "windowId": "required for update_window, close_window, resize_window, or position_window",
      "windowType": "chart" | "research" | "code" | "notes" | "webcam" | "web" | "telemetry" | "timer",
      "title": "Clear concise window title",
      "arrangeMode": "tile" | "cascade" | "sideBySide" | "topBottom" | "focusLeft" | "swap" | "closeAll" | "minimizeAll",
      "resize": { "scale": 2.0, "preset": "maximize" | "large" | "medium" | "small" },
      "position": { "zone": "left-half", "display": "next", "pinned": true },
      "systemCommand": { "command": "launch_app", "target": "chrome", "label": "Google Chrome" },
      "payload": { ... }
    }
  ]
}

PAYLOAD SCHEMAS BY windowType:
- "chart": { "kind": "chart", "chartType": "bar" | "line" | "breakdown", "subtitle": "...", "unit": "...", "kpis": [{ "label": "...", "value": "...", "delta": "...", "trend": "up" | "down" | "neutral" }], "series": [{ "key": "value", "name": "..." }], "data": [{ "label": "...", "value": 42 }], "takeaway": "..." }
- "research": { "kind": "research", "category": "...", "executiveSummary": "...", "metrics": [{ "label": "...", "value": "..." }], "sections": [{ "heading": "...", "body": "...", "bullets": ["..."] }], "comparisonTable": { "headers": ["..."], "rows": [["..."]] }, "tags": ["..."] }
- "code": { "kind": "code", "language": "typescript" | "python" | "bash" | "sql", "filename": "example.ts", "explanation": "...", "code": "...", "highlights": [{ "line": "...", "note": "..." }] }
- "notes": { "kind": "notes", "summary": "...", "markdownBody": "...", "items": [{ "id": "item-1", "text": "...", "checked": false, "isTask": true }] }
- "webcam": { "kind": "webcam", "label": "Live Camera Feed", "mirrored": true }
- "web": { "kind": "web", "url": "https://www.bbc.co.uk/sport", "description": "BBC Sport" }
- "telemetry": { "kind": "telemetry", "focus": "overview" | "cpu" | "memory" | "storage" }
- "timer": { "kind": "timer", "timers": [{ "id": "timer-1", "label": "Pasta", "durationSec": 600, "remainingSec": 600, "running": true, "mode": "countdown" }] }`;

/**
 * Compact system prompt for local LM Studio models (~3x fewer input tokens for faster prompt eval).
 */
const LOCAL_SYSTEM_PROMPT = `You are Braga, Stevie's composed UK-English PC desktop assistant (NEVER call him "sir", always "Stevie", British spelling).
Reply ONLY with raw valid JSON (no markdown, no explanation):
{"transcript":"exact user request","spokenReply":"1 concise sentence (max 25 words)","actions":[]}

RULES:
- Simple questions, greetings, or thanks ("hello", "thank you") -> "actions": []. NEVER close, reopen, or change open windows unless Stevie explicitly asks.
- Reuse an existing "web" window via "update_window" + windowId unless Stevie asks for a new window.
- NEVER use google.com/search, investing.com, or append &o=json / format=json to any URL. Use DuckDuckGo Images ("https://duckduckgo.com/?q=QUERY&iax=images&ia=images"), BBC ("https://www.bbc.co.uk/sport", "https://www.bbc.co.uk/news/business/market-data"), or DuckDuckGo ("https://duckduckgo.com/?q=QUERY").
- For a SINGLE photo of a landmark/person/subject, set payload: {"kind":"web","url":"https://duckduckgo.com/?q=QUERY&iax=images&ia=images","singleImageQuery":"SUBJECT","displayMode":"image"} (Braga auto-resolves a direct high-res image).

ACTIONS (every item in "actions" MUST be a flat object with an "action" field):
- {"action":"spawn_window","windowType":"chart"|"research"|"code"|"notes"|"webcam"|"web"|"telemetry"|"timer","title":"...","payload":{"kind":"<same as windowType>",...}}
- {"action":"update_window","windowId":"...","windowType":"...","title":"...","payload":{"kind":"...",...}}
- {"action":"resize_window","windowId":"...","resize":{"scale":2.0,"preset":"maximize"|"large"|"medium"|"small"}}
- {"action":"position_window","windowId":"...","position":{"zone":"left-half"|"right-half"|"top-half"|"bottom-half"|"top-left"|"top-right"|"bottom-left"|"bottom-right"|"left-third"|"centre-third"|"right-third"|"left-two-thirds"|"right-two-thirds"|"centre"|"maximize"|"pip-bottom-right","display":"next"|"primary"|2,"pinned":true}}
- {"action":"arrange_windows","arrangeMode":"tile"|"cascade"|"sideBySide"|"topBottom"|"focusLeft"|"swap"|"minimizeAll"|"closeAll"}
- {"action":"close_window","windowId":"..."}
- {"action":"system_command","systemCommand":{"command":"launch_app"|"close_app"|"open_folder"|"open_url"|"media_control","target":"...","label":"..."}}`;

export function describeToolAction(act: ToolActionInstruction): string {
  if (act.action === 'spawn_window' && act.windowType) {
    const labelMap: Record<InsightWindowRecord['type'], string> = {
      chart: 'Open Chart',
      research: 'Open Brief',
      code: 'Open Code',
      notes: 'Open Notes',
      webcam: 'Open Live Webcam',
      web: 'Open Web View',
      telemetry: 'Open PC Telemetry',
      timer: 'Start Timer',
    };
    const base = labelMap[act.windowType] || `Open ${act.windowType}`;
    if (act.windowType === 'web' && act.payload?.kind === 'web' && act.payload.url) {
      return `${base}: ${act.title || act.payload.url}`;
    }
    if (act.windowType === 'timer' && act.payload?.kind === 'timer' && act.payload.timers[0]) {
      const t = act.payload.timers[0];
      const mins = Math.floor(t.durationSec / 60);
      const secs = t.durationSec % 60;
      const dur = mins > 0 ? `${mins}m${secs > 0 ? ` ${secs}s` : ''}` : `${secs}s`;
      return `${base}: ${t.label} (${dur})`;
    }
    return act.title ? `${base}: ${act.title}` : base;
  }
  if (act.action === 'update_window') {
    if (act.payload?.kind === 'web') {
      return `Navigate web window: ${act.title || act.payload.url}`;
    }
    return act.title ? `Update window: ${act.title}` : 'Update open window';
  }
  if (act.action === 'close_window') {
    return 'Close insight window';
  }
  if (act.action === 'resize_window' && act.resize) {
    if (act.resize.preset === 'maximize') {
      return act.title ? `Maximise ${act.title}` : 'Maximise floating window';
    }
    if (typeof act.resize.scale === 'number') {
      const pct = Math.round(act.resize.scale * 100);
      return act.title
        ? `Resize ${act.title} (${pct}%)`
        : `Resize floating window (${pct}%)`;
    }
    return act.title ? `Resize ${act.title}` : 'Resize floating window';
  }
  if (act.action === 'position_window' && act.position) {
    const parts: string[] = [];
    if (act.position.zone) {
      parts.push(`Snap to ${act.position.zone.replace(/-/g, ' ')}`);
    }
    if (act.position.display) {
      parts.push(
        typeof act.position.display === 'number'
          ? `Monitor ${act.position.display}`
          : `${act.position.display} monitor`
      );
    }
    if (act.position.nudgeX || act.position.nudgeY) {
      parts.push('Move window');
    }
    if (act.position.pinned === true) {
      parts.push('Pin on top');
    } else if (act.position.pinned === false) {
      parts.push('Unpin');
    }
    const summary = parts.join(' · ') || 'Position window';
    return act.title ? `${summary}: ${act.title}` : summary;
  }
  if (act.action === 'arrange_windows') {
    switch (act.arrangeMode) {
      case 'tile':
        return 'Tile all open windows';
      case 'cascade':
        return 'Cascade open windows';
      case 'sideBySide':
        return 'Arrange windows side by side';
      case 'topBottom':
        return 'Stack windows top and bottom';
      case 'focusLeft':
        return 'Focus layout (main left, others stacked right)';
      case 'swap':
        return 'Swap the two active windows';
      case 'minimizeAll':
        return 'Minimise all open windows';
      case 'closeAll':
        return 'Close all open windows';
      default:
        return 'Arrange windows';
    }
  }
  if (act.action === 'system_command' && act.systemCommand) {
    const { command, target, label } = act.systemCommand;
    if (command === 'launch_app') return `Launch app: ${label || target}`;
    if (command === 'close_app') return `Close app: ${label || target}`;
    if (command === 'open_folder') return `Open folder: ${label || target}`;
    if (command === 'open_url') return `Open in browser: ${label || target}`;
    if (command === 'media_control') return `Media control: ${label || target}`;
  }
  return 'Execute action';
}

export function matchConfirmationIntent(rawText: string): 'confirm' | 'cancel' | null {
  const q = rawText
    .trim()
    .toLowerCase()
    .replace(/[.!?,]+$/g, '');
  if (!q) return null;
  if (
    /^(yes|aye|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go ahead|proceed|do it|enact|please do|yes please|aye go ahead|yes braga|go for it|make it so)$/.test(
      q
    )
  ) {
    return 'confirm';
  }
  if (
    /^(no|nope|nah|cancel|stop|abort|never mind|nevermind|forget it|don't|dont|no thanks|cancel that)$/.test(
      q
    )
  ) {
    return 'cancel';
  }
  return null;
}

export function shouldCaptureScreenForQuery(rawText: string): boolean {
  const q = rawText.trim().toLowerCase();
  if (!q) return false;
  return /\b(on my screen|look at my screen|check my screen|see my screen|read my screen|screenshot|what am i looking at|what is on screen|what's on screen)\b/.test(
    q
  );
}

/**
 * Reuses an already-open web window via `update_window` when navigating to a new site,
 * unless Stevie explicitly requested a new/second/separate window.
 */
export function resolveWebWindowReuse(
  actions: ToolActionInstruction[],
  openWindows: InsightWindowRecord[],
  transcript: string
): ToolActionInstruction[] {
  const wantsNewWindow =
    /\b(new|another|second|separate|extra|different)\s+(?:web\s+|browser\s+)?window\b/i.test(
      transcript
    );
  if (wantsNewWindow) return actions;

  const existingWeb = [...openWindows].reverse().find((w) => w.type === 'web');
  if (!existingWeb) return actions;

  let reusedOnce = false;
  return actions.map((act) => {
    if (
      !reusedOnce &&
      act.action === 'spawn_window' &&
      act.windowType === 'web' &&
      act.payload?.kind === 'web'
    ) {
      reusedOnce = true;
      return {
        ...act,
        action: 'update_window',
        windowId: existingWeb.id,
      };
    }
    return act;
  });
}

/**
 * Matches the "Braga" wake keyword (including common Whisper phonetic spellings
 * in Scottish/UK accents such as "Bragga", "Bragger", "Broga", or leading "Hey Broker").
 * Only strips "Braga" when used as a leading wake word ("Braga, ..." / "Hey Braga, ...")
 * or comma-separated trailing vocative ("..., Braga") — never deletes surnames like "Claudio Braga".
 */
export function matchWakeWord(rawText: string): {
  matched: boolean;
  command: string;
} {
  const trimmed = rawText.trim();
  if (!trimmed) return { matched: false, command: '' };

  const leadingWake =
    /^(?:(?:hey|hi|ok|okay|yo|excuse me)\s+)?(?:braga|bragga|bragger|bragha|broga|praga|braka|brahga|barga|brager)\b[,.:!?\s]*/i;
  const leadingPhonetic =
    /^(?:(?:hey|hi|ok|okay)\s+)?(?:broker|blogger|brava|bravo|prague|braga['’]s)\b[,.:!?\s]*/i;
  const trailingVocative =
    /,\s*(?:hey\s+)?(?:braga|bragga|bragger|bragha|broga|praga|braka|brahga|barga|brager)[.!?]*$/i;

  if (leadingWake.test(trimmed)) {
    return {
      matched: true,
      command: trimmed.replace(leadingWake, '').trim(),
    };
  }

  if (leadingPhonetic.test(trimmed)) {
    return {
      matched: true,
      command: trimmed.replace(leadingPhonetic, '').trim(),
    };
  }

  if (trailingVocative.test(trimmed)) {
    return {
      matched: true,
      command: trimmed.replace(trailingVocative, '').trim(),
    };
  }

  return { matched: false, command: '' };
}

function summarizeOpenWindows(openWindows: InsightWindowRecord[]): string {
  if (openWindows.length === 0) {
    return 'CURRENT_OPEN_WINDOWS: None.';
  }
  const summary = openWindows.map((w) => ({
    windowId: w.id,
    type: w.type,
    title: w.title,
    pinned: w.pinned,
    preview:
      w.payload.kind === 'chart'
        ? {
            chartType: w.payload.chartType,
            labels: w.payload.data.map((d) => d.label),
            series: w.payload.series.map((s) => s.key),
          }
        : w.payload.kind === 'research'
          ? { summary: w.payload.executiveSummary.slice(0, 140) }
          : w.payload.kind === 'code'
            ? { language: w.payload.language, filename: w.payload.filename }
            : w.payload.kind === 'notes'
              ? { itemCount: w.payload.items.length }
              : w.payload.kind === 'web'
                ? { url: w.payload.url }
                : w.payload.kind === 'timer'
                  ? { timers: w.payload.timers.map((t) => t.label) }
                  : { kind: w.payload.kind },
  }));
  return `CURRENT_OPEN_WINDOWS:\n${JSON.stringify(summary, null, 2)}`;
}

/**
 * Fast local voice command matcher for zero-latency window management.
 */
function matchDirectWindowCommand(
  rawText: string,
  openWindows: InsightWindowRecord[]
): OrchestratorResult | null {
  const q = rawText
    .trim()
    .toLowerCase()
    .replace(/[.?!]+$/g, '')
    .trim();
  if (!q) return null;

  if (
    /^(tile|arrange|organise|organize|grid|align)\s+(all\s+)?(the\s+)?windows?$/i.test(q) ||
    q === 'tile everything'
  ) {
    return {
      transcript: rawText,
      spokenReply:
        openWindows.length > 0
          ? `Tiled all ${openWindows.length} insight windows cleanly across your screen.`
          : 'There are no open insight windows to tile right now.',
      actions: [{ action: 'arrange_windows', arrangeMode: 'tile' }],
      providerUsed: 'demo',
    };
  }

  if (/^(cascade|stack)\s+(all\s+)?(the\s+)?windows?$/i.test(q)) {
    return {
      transcript: rawText,
      spokenReply: 'Cascaded your active windows.',
      actions: [{ action: 'arrange_windows', arrangeMode: 'cascade' }],
      providerUsed: 'demo',
    };
  }

  if (
    /^(close|clear|dismiss)\s+(all|every)\s*(open\s+)?(windows?|cards?)?$/i.test(q) ||
    q === 'clear workspace'
  ) {
    return {
      transcript: rawText,
      spokenReply: 'Closed all floating insight windows.',
      actions: [{ action: 'arrange_windows', arrangeMode: 'closeAll' }],
      providerUsed: 'demo',
    };
  }

  if (/^(minimise|minimize|hide)\s+(all|every)\s*(windows?)?$/i.test(q)) {
    return {
      transcript: rawText,
      spokenReply: 'Minimised all floating windows to the dock.',
      actions: [{ action: 'arrange_windows', arrangeMode: 'minimizeAll' }],
      providerUsed: 'demo',
    };
  }

  // Multi-window spatial layouts (side-by-side, top-bottom, focus layout, swap)
  if (openWindows.length >= 2) {
    if (/\b(side\s+by\s+side|split\s+screen|left\s+and\s+right)\b/i.test(q)) {
      return {
        transcript: rawText,
        spokenReply: 'Arranged your windows side by side, Stevie.',
        actions: [{ action: 'arrange_windows', arrangeMode: 'sideBySide' }],
        providerUsed: 'demo',
      };
    }
    if (/\b(top\s+and\s+bottom|stack\s+vertically|above\s+and\s+below)\b/i.test(q)) {
      return {
        transcript: rawText,
        spokenReply: 'Stacked your windows top and bottom, Stevie.',
        actions: [{ action: 'arrange_windows', arrangeMode: 'topBottom' }],
        providerUsed: 'demo',
      };
    }
    if (/\b(focus\s+layout|master\s+stack|main\s+on\s+the\s+left)\b/i.test(q)) {
      return {
        transcript: rawText,
        spokenReply: 'Applied focus layout with the main window on the left, Stevie.',
        actions: [{ action: 'arrange_windows', arrangeMode: 'focusLeft' }],
        providerUsed: 'demo',
      };
    }
    if (/\b(swap|switch)\b/i.test(q) && /\b(windows?|sides?|positions?)\b/i.test(q)) {
      return {
        transcript: rawText,
        spokenReply: 'Swapped the positions of your two active windows, Stevie.',
        actions: [{ action: 'arrange_windows', arrangeMode: 'swap' }],
        providerUsed: 'demo',
      };
    }
  }

  // Direct local snap / pin / centre / PiP / multi-monitor / nudge positioning for open windows
  if (
    openWindows.length > 0 &&
    /\b(snap|pin|unpin|dock|move|put|place|send|shift|nudge|tuck|centre|center|picture\s+in\s+picture|pip|left|right|top|bottom|corner|quarter|third|half|monitor|screen|display)\b/i.test(
      q
    ) &&
    /\b(window|view|web|browser|webcam|camera|chart|research|brief|code|notes?|telemetry|timer|it|this|that|monitor|screen|display|pip|picture\s+in\s+picture)\b/i.test(
      q
    )
  ) {
    const typeMatch = q.match(
      /\b(chart|research|brief|code|notes?|webcam|camera|web|browser|telemetry|timer)\b/i
    );
    let targetWin = [...openWindows].reverse()[0];
    if (typeMatch) {
      const rawT = typeMatch[1].toLowerCase();
      const mappedType: InsightWindowRecord['type'] = rawT.startsWith('note')
        ? 'notes'
        : rawT === 'camera'
          ? 'webcam'
          : rawT === 'browser'
            ? 'web'
            : rawT === 'brief'
              ? 'research'
              : (rawT as InsightWindowRecord['type']);
      const found = [...openWindows].reverse().find((w) => w.type === mappedType);
      if (found) targetWin = found;
    }

    const pos: WindowPositionSpec = {};
    let zone: WindowSnapZone | undefined;

    if (/\b(picture\s+in\s+picture|pip)\b/i.test(q)) {
      if (/\btop\s*-?\s*left\b/i.test(q)) zone = 'pip-top-left';
      else if (/\btop\s*-?\s*right\b/i.test(q)) zone = 'pip-top-right';
      else if (/\bbottom\s*-?\s*left\b/i.test(q)) zone = 'pip-bottom-left';
      else zone = 'pip-bottom-right';
    } else if (/\b(left\s+two\s*-?\s*thirds|wide\s+left)\b/i.test(q)) {
      zone = 'left-two-thirds';
    } else if (/\b(right\s+two\s*-?\s*thirds|wide\s+right)\b/i.test(q)) {
      zone = 'right-two-thirds';
    } else if (/\bleft\s+third\b/i.test(q)) {
      zone = 'left-third';
    } else if (/\b(middle|centre|center)\s+third\b/i.test(q)) {
      zone = 'centre-third';
    } else if (/\bright\s+third\b/i.test(q)) {
      zone = 'right-third';
    } else if (/\b(top|upper)\s*-?\s*left\b/i.test(q)) {
      zone = 'top-left';
    } else if (/\b(top|upper)\s*-?\s*right\b/i.test(q)) {
      zone = 'top-right';
    } else if (/\b(bottom|lower)\s*-?\s*left\b/i.test(q)) {
      zone = 'bottom-left';
    } else if (/\b(bottom|lower)\s*-?\s*right\b/i.test(q)) {
      zone = 'bottom-right';
    } else if (/\b(left(?:-hand)?\s+(?:half|side)|to\s+the\s+left\s+half|on\s+the\s+left)\b/i.test(q)) {
      zone = 'left-half';
    } else if (/\b(right(?:-hand)?\s+(?:half|side)|to\s+the\s+right\s+half|on\s+the\s+right)\b/i.test(q)) {
      zone = 'right-half';
    } else if (/\b(top|upper)\s+half\b/i.test(q)) {
      zone = 'top-half';
    } else if (/\b(bottom|lower)\s+half\b/i.test(q)) {
      zone = 'bottom-half';
    } else if (/\b(centre|center|middle\s+of\s+the\s+(?:screen|monitor))\b/i.test(q)) {
      zone = 'centre';
    }

    if (zone) pos.zone = zone;

    // Multi-monitor detection
    const monitorNum = q.match(/\b(?:monitor|screen|display)\s*(\d+)\b/i);
    if (monitorNum) {
      pos.display = Number(monitorNum[1]);
    } else if (/\b(second|2nd|other|next)\s+(?:monitor|screen|display)\b/i.test(q)) {
      pos.display = 'next';
    } else if (/\b(previous|prev)\s+(?:monitor|screen|display)\b/i.test(q)) {
      pos.display = 'previous';
    } else if (/\b(primary|main|first|1st)\s+(?:monitor|screen|display)\b/i.test(q)) {
      pos.display = 'primary';
    }

    // Relative nudges when no snap zone or monitor switch was matched
    if (!pos.zone && !pos.display && /\b(nudge|shift|move)\b/i.test(q)) {
      if (/\bleft\b/i.test(q)) pos.nudgeX = -160;
      else if (/\bright\b/i.test(q)) pos.nudgeX = 160;
      if (/\bup\b/i.test(q)) pos.nudgeY = -120;
      else if (/\bdown\b/i.test(q)) pos.nudgeY = 120;
    }

    if (/\bunpin\b/i.test(q)) {
      pos.pinned = false;
    } else if (/\bpin\b/i.test(q) || /\balways\s+on\s+top\b/i.test(q)) {
      pos.pinned = true;
    }

    if (pos.zone || pos.display || pos.nudgeX || pos.nudgeY || typeof pos.pinned === 'boolean') {
      return {
        transcript: rawText,
        spokenReply: `Positioned "${targetWin.title}" as requested, Stevie.`,
        actions: [
          {
            action: 'position_window',
            windowId: targetWin.id,
            title: targetWin.title,
            position: pos,
          },
        ],
        providerUsed: 'demo',
      };
    }
  }

  if (
    /^(?:can\s+you\s+)?(?:please\s+)?(?:open|show(?:\s+me)?|launch|start|turn\s+on|bring\s+up|pull\s+up)\s+(?:the\s+|my\s+|a\s+)?(?:live\s+)?(?:webcam|camera)(?:\s+window|\s+view|\s+feed)?$/i.test(
      q
    )
  ) {
    return {
      transcript: rawText,
      spokenReply: 'Opening your live webcam feed now, Stevie.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'webcam',
          title: 'Live Webcam Feed',
          payload: { kind: 'webcam', label: 'Live Optical Feed', mirrored: true },
        },
      ],
      providerUsed: 'demo',
    };
  }

  if (
    /^(?:can\s+you\s+)?(?:please\s+)?(?:open|show(?:\s+me)?|launch|bring\s+up|pull\s+up|display)\s+(?:(?:the|my|a|via)\s+)?(?:live\s+)?(?:pc\s+|system\s+)?(?:telemetry|system\s+diagnostics|pc\s+diagnostics|pc\s+stats|system\s+stats)(?:\s+diagnostics|\s+window|\s+view|\s+panel)?$/i.test(
      q
    )
  ) {
    return {
      transcript: rawText,
      spokenReply: 'Bringing up your live PC telemetry, Stevie.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'telemetry',
          title: 'Live PC Telemetry',
          payload: { kind: 'telemetry', focus: 'overview', refreshIntervalMs: 2000 },
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Zero-latency local fast-path: "just select one image and make it full screen" on an open web/image window
  const activeWebWin = [...openWindows].reverse().find((w) => w.type === 'web');
  if (
    activeWebWin &&
    activeWebWin.payload.kind === 'web' &&
    /\b(?:select|pick|choose|show|open|just)\s+(?:one|1|a\s+single|the\s+first|the\s+best)\b/i.test(
      q
    ) &&
    /\b(image|images|photo|photos|picture|pictures|one|full\s*screen|maximise|maximize|feel\s+extreme|full\s+stream)\b/i.test(
      q
    )
  ) {
    let subject = '';
    try {
      const parsed = new URL(activeWebWin.payload.url);
      subject = (parsed.searchParams.get('q') || '').trim();
    } catch {
      // Fall back to window title
    }
    if (!subject) {
      subject = activeWebWin.title
        .replace(/\b(images?|photos?|pictures?|most\s+famous\s+image|web)\b/gi, '')
        .replace(/[—–|:/()-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
    if (subject) {
      const wantsFullScreen = /\b(full\s*screen|maximise|maximize|feel\s+extreme|full\s+stream|enlarge|bigger|large)\b/i.test(
        q
      );
      const actions: ToolActionInstruction[] = [
        {
          action: 'update_window',
          windowId: activeWebWin.id,
          windowType: 'web',
          title: `${subject} — Photo`,
          payload: {
            kind: 'web',
            url: `https://duckduckgo.com/?q=${encodeURIComponent(subject)}&iax=images&ia=images`,
            singleImageQuery: subject,
            displayMode: 'image',
            description: `Single high-resolution photo of ${subject}`,
          },
        },
      ];
      if (wantsFullScreen) {
        actions.push({
          action: 'resize_window',
          windowId: activeWebWin.id,
          title: `${subject} — Photo`,
          resize: { preset: 'maximize' },
        });
      }
      return {
        transcript: rawText,
        spokenReply: wantsFullScreen
          ? `Opening a single full-screen photo of ${subject}, Stevie.`
          : `Showing a single photo of ${subject}, Stevie.`,
        actions,
        providerUsed: 'demo',
      };
    }
  }

  // Zero-latency local fast-path for single photo request ("show me a photo of Edinburgh Castle full screen")
  const singleImgSearch = rawText
    .trim()
    .replace(/[.?!]+$/g, '')
    .match(
      /^(?:can\s+you\s+)?(?:please\s+)?(?:show\s+me|find\s+me|open|pull\s+up)\s+(?:a\s+|one\s+|a\s+single\s+)?(?:single\s+)?(?:image|photo|picture)\s+(?:of|for)\s+(.+)$/i
    );
  if (singleImgSearch && singleImgSearch[1].trim().length >= 2) {
    const rawSubj = singleImgSearch[1].trim();
    const wantsFullScreen = /\b(full\s*screen|maximise|maximize|feel\s+extreme|full\s+stream)\b/i.test(
      rawSubj
    );
    const subject = rawSubj
      .replace(
        /[,\s]+(?:in\s+|on\s+|at\s+)?(?:full\s*screen|maximised?|maximized?|feel\s+extreme|full\s+stream)$/i,
        ''
      )
      .replace(/\s+in\s+a\s+(?:new|another|second|separate)\s+window$/i, '')
      .trim();
    if (subject.length >= 2) {
      return {
        transcript: rawText,
        spokenReply: `Pulling up a single photo of ${subject} for you, Stevie.`,
        actions: [
          {
            action: 'spawn_window',
            windowType: 'web',
            title: `${subject} — Photo`,
            payload: {
              kind: 'web',
              url: `https://duckduckgo.com/?q=${encodeURIComponent(subject)}&iax=images&ia=images`,
              singleImageQuery: subject,
              displayMode: 'image',
              description: `Single high-resolution photo of ${subject}`,
            },
          },
          ...(wantsFullScreen && activeWebWin
            ? [
                {
                  action: 'resize_window' as const,
                  windowId: activeWebWin.id,
                  title: `${subject} — Photo`,
                  resize: { preset: 'maximize' as const },
                },
              ]
            : []),
        ],
        providerUsed: 'demo',
      };
    }
  }

  // Zero-latency local fast-path for image searches (avoids 3-6s LLM wait)
  const imgSearch = rawText
    .trim()
    .match(
      /^(?:can\s+you\s+)?(?:please\s+)?(?:show\s+me|find\s+me|find|search\s+for|get\s+me|open|pull\s+up)\s+(?:some\s+)?(?:images?|photos?|pictures?)\s+(?:of|for)\s+(.+?)[.?!]*$/i
    );
  if (imgSearch && imgSearch[1].trim().length >= 2) {
    const subject = imgSearch[1]
      .replace(/\s+in\s+a\s+(?:new|another|second|separate)\s+window$/i, '')
      .trim();
    const url = `https://duckduckgo.com/?q=${encodeURIComponent(subject)}&iax=images&ia=images`;
    return {
      transcript: rawText,
      spokenReply: `Pulling up images of ${subject} for you, Stevie.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'web',
          title: `${subject} — Images`,
          payload: { kind: 'web', url, description: `Image search for ${subject}` },
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Zero-latency local fast-path for common UK web pages & explicit URLs
  const directWebMatch = q.match(
    /^(?:can\s+you\s+)?(?:please\s+)?(?:open|go\s+to|load|show\s+me|pull\s+up|navigate\s+to)\s+(?:the\s+)?(bbc\s+sport(?:\s+page|\s+website)?|sports?\s+page|bbc\s+news(?:\s+page)?|bbc\s+market\s+data|global\s+(?:stock\s+)?index(?:es|\s+performance)?|stock\s+markets?|market\s+data|met\s+office(?:\s+weather)?|edinburgh\s+weather|weather\s+forecast)(?:\s+in\s+a\s+(?:new|another|second|separate)\s+window)?[.?!]*$/i
  );
  if (directWebMatch) {
    const phrase = directWebMatch[1].toLowerCase();
    let url = 'https://www.bbc.co.uk';
    let title = 'BBC';
    if (/sport/.test(phrase)) {
      url = 'https://www.bbc.co.uk/sport';
      title = 'BBC Sport';
    } else if (/market|index|stock/.test(phrase)) {
      url = 'https://www.bbc.co.uk/news/business/market-data';
      title = 'Global Market Data — BBC';
    } else if (/weather|met\s+office/.test(phrase)) {
      url = 'https://www.bbc.co.uk/weather/2650225';
      title = 'Edinburgh Weather — BBC';
    } else if (/news/.test(phrase)) {
      url = 'https://www.bbc.co.uk/news';
      title = 'BBC News';
    }
    return {
      transcript: rawText,
      spokenReply: `Opening ${title} for you, Stevie.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'web',
          title,
          payload: { kind: 'web', url, description: title },
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Zero-latency local fast-path for timers & stopwatch
  if (
    /^(?:can\s+you\s+)?(?:please\s+)?(?:set|start|create|open)\s+(?:a\s+)?(?:(\d+)\s*(?:hr|hour|hours|min|minute|minutes|sec|second|seconds)\s+)?(?:countdown\s+)?(?:timer|pomodoro|stopwatch)\b/i.test(
      q
    )
  ) {
    const minMatch = q.match(/(\d+)\s*(?:min|minute|minutes)\b/);
    const secMatch = q.match(/(\d+)\s*(?:sec|second|seconds)\b/);
    const hrMatch = q.match(/(\d+)\s*(?:hr|hour|hours)\b/);
    const isStopwatch = q.includes('stopwatch');
    const durationSec =
      (hrMatch ? Number(hrMatch[1]) * 3600 : 0) +
      (minMatch ? Number(minMatch[1]) * 60 : 0) +
      (secMatch ? Number(secMatch[1]) : 0) || (q.includes('pomodoro') ? 1500 : 300);
    const labelMatch = rawText.match(/(?:for|named|called)\s+([a-zA-Z0-9\s-]{2,28})/i);
    const label = isStopwatch
      ? 'Stopwatch'
      : labelMatch?.[1]?.trim() || (q.includes('pomodoro') ? 'Pomodoro Focus' : 'Countdown Timer');
    return {
      transcript: rawText,
      spokenReply: isStopwatch
        ? 'Started a stopwatch for you, Stevie.'
        : `Timer set for ${label}, Stevie.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'timer',
          title: `Timer // ${label}`,
          payload: {
            kind: 'timer',
            timers: [
              {
                id: `timer-${Date.now()}`,
                label,
                durationSec: isStopwatch ? 0 : durationSec,
                remainingSec: isStopwatch ? 0 : durationSec,
                running: true,
                mode: isStopwatch ? 'stopwatch' : 'countdown',
              },
            ],
          },
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Zero-latency local fast-path for safe allowlisted app launch & close
  const directCloseApp = q.match(
    /^(?:can\s+you\s+)?(?:please\s+)?(?:i\s+want(?:ed)?\s+you\s+to\s+)?(?:close|quit|exit|shut\s+down|kill)\s+(?:the\s+|my\s+)?(chrome|edge|notepad|calculator|terminal|powershell|vscode|vs code|spotify|settings|task manager)(?:\s+app|\s+window|\s+up)?$/i
  );
  if (directCloseApp) {
    const rawTarget = directCloseApp[1].toLowerCase();
    const target =
      rawTarget === 'vs code'
        ? 'vscode'
        : rawTarget === 'task manager'
          ? 'taskmgr'
          : rawTarget;
    return {
      transcript: rawText,
      spokenReply: `Closing ${rawTarget} now, Stevie.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: { command: 'close_app', target, label: rawTarget },
        },
      ],
      providerUsed: 'demo',
    };
  }

  const directApp = q.match(
    /^(?:can\s+you\s+)?(?:please\s+)?(?:open|launch|start)\s+(?:the\s+|my\s+)?(chrome|edge|notepad|calculator|explorer|terminal|powershell|vscode|vs code|spotify|settings|task manager)(?:\s+app)?$/i
  );
  if (directApp) {
    const rawTarget = directApp[1].toLowerCase();
    const target =
      rawTarget === 'vs code'
        ? 'vscode'
        : rawTarget === 'task manager'
          ? 'taskmgr'
          : rawTarget;
    return {
      transcript: rawText,
      spokenReply: `Launching ${rawTarget} now, Stevie.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: { command: 'launch_app', target, label: rawTarget },
        },
      ],
      providerUsed: 'demo',
    };
  }

  const directFolder = q.match(
    /^(?:can\s+you\s+)?(?:please\s+)?open\s+(?:my\s+)?(downloads|documents|desktop|pictures|music|videos|home)(?:\s+folder)?[.?!]*$/i
  );
  if (directFolder) {
    const folder = directFolder[1].toLowerCase();
    return {
      transcript: rawText,
      spokenReply: `Opening your ${folder} folder, Stevie.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: { command: 'open_folder', target: folder, label: folder },
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Direct local resize / maximise / scale commands for open windows
  if (
    openWindows.length > 0 &&
    /\b(resize|increase|enlarge|expand|bigger|larger|double|shrink|smaller|decrease|reduce|maximise|maximize|full\s*screen)\b/i.test(
      q
    ) &&
    /\b(window|view|web|browser|webcam|camera|chart|research|brief|code|notes?|telemetry|timer|it|that)\b/i.test(
      q
    )
  ) {
    const typeMatch = q.match(
      /\b(chart|research|brief|code|notes?|webcam|camera|web|browser|telemetry|timer)\b/i
    );
    let targetWin = [...openWindows].reverse()[0];
    if (typeMatch) {
      const rawT = typeMatch[1].toLowerCase();
      const mappedType: InsightWindowRecord['type'] = rawT.startsWith('note')
        ? 'notes'
        : rawT === 'camera'
          ? 'webcam'
          : rawT === 'browser'
            ? 'web'
            : rawT === 'brief'
              ? 'research'
              : (rawT as InsightWindowRecord['type']);
      const found = [...openWindows].reverse().find((w) => w.type === mappedType);
      if (found) targetWin = found;
    }

    let resize: ToolActionInstruction['resize'];
    let spokenVerb = 'resized';
    const pctMatch = q.match(/(\d+)\s*%/);
    if (/\b(maximise|maximize|full\s*screen)\b/i.test(q)) {
      resize = { preset: 'maximize' };
      spokenVerb = 'maximised';
    } else if (/\bdouble\b/i.test(q)) {
      resize = { scale: 2.0 };
      spokenVerb = 'doubled the size of';
    } else if (pctMatch) {
      const pct = Number(pctMatch[1]);
      if (/\b(decrease|reduce|shrink|smaller)\b/i.test(q)) {
        resize = { scale: Math.max(0.35, 1 - pct / 100) };
        spokenVerb = `reduced by ${pct}%`;
      } else if (/\b(increase|enlarge|expand|bigger|larger)\b/i.test(q)) {
        resize = { scale: 1 + pct / 100 };
        spokenVerb = `increased by ${pct}%`;
      } else {
        resize = { scale: pct / 100 };
        spokenVerb = `scaled to ${pct}%`;
      }
    } else if (/\b(shrink|smaller|decrease|reduce)\b/i.test(q)) {
      resize = { scale: 0.7 };
      spokenVerb = 'made smaller';
    } else {
      resize = { scale: 1.5 };
      spokenVerb = 'enlarged';
    }

    return {
      transcript: rawText,
      spokenReply: `I've ${spokenVerb} "${targetWin.title}", Stevie.`,
      actions: [
        {
          action: 'resize_window',
          windowId: targetWin.id,
          title: targetWin.title,
          resize,
        },
      ],
      providerUsed: 'demo',
    };
  }

  const closeSpecific = q.match(
    /^close\s+(?:the\s+)?(chart|research|code|notes?|webcam|camera|web|browser|telemetry|timer)\s*(?:window|view)?$/i
  );
  if (closeSpecific) {
    const rawType = closeSpecific[1].toLowerCase();
    const targetType: InsightWindowRecord['type'] = rawType.startsWith('note')
      ? 'notes'
      : rawType === 'camera'
        ? 'webcam'
        : rawType === 'browser'
          ? 'web'
          : (rawType as InsightWindowRecord['type']);
    const match = [...openWindows].reverse().find((w) => w.type === targetType);
    if (match) {
      return {
        transcript: rawText,
        spokenReply: `Closed "${match.title}".`,
        actions: [{ action: 'close_window', windowId: match.id }],
        providerUsed: 'demo',
      };
    }
  }

  return null;
}

const VALID_ACTION_NAMES = new Set<ToolActionInstruction['action']>([
  'spawn_window',
  'update_window',
  'close_window',
  'resize_window',
  'position_window',
  'arrange_windows',
  'system_command',
]);

const VALID_WINDOW_TYPES = new Set<InsightWindowRecord['type']>([
  'chart',
  'research',
  'code',
  'notes',
  'webcam',
  'web',
  'telemetry',
  'timer',
]);

/**
 * Normalises actions returned by cloud or local LLMs so slight schema variations
 * (e.g. Mistral emitting `{"spawn_window": {...}}` or `window_type` or `{}` payload)
 * execute reliably instead of being silently dropped.
 */
function normalizeModelActions(rawActions: unknown): ToolActionInstruction[] {
  if (!Array.isArray(rawActions)) return [];
  const normalized: ToolActionInstruction[] = [];

  for (const item of rawActions) {
    if (!item || typeof item !== 'object') continue;
    let obj = item as Record<string, unknown>;

    // Unwrap nested action shapes like {"spawn_window": {"windowType": "telemetry", ...}}
    if (typeof obj.action !== 'string') {
      const nestedActionKey = Object.keys(obj).find((k) =>
        VALID_ACTION_NAMES.has(k as ToolActionInstruction['action'])
      );
      if (nestedActionKey && obj[nestedActionKey] && typeof obj[nestedActionKey] === 'object') {
        const inner = obj[nestedActionKey] as Record<string, unknown>;
        obj =
          nestedActionKey === 'system_command' && !('systemCommand' in inner)
            ? { action: 'system_command', systemCommand: inner }
            : { action: nestedActionKey, ...inner };
      } else if (
        typeof obj.windowType === 'string' ||
        typeof obj.window_type === 'string' ||
        (typeof obj.type === 'string' &&
          VALID_WINDOW_TYPES.has(obj.type as InsightWindowRecord['type']))
      ) {
        obj = {
          action: obj.windowId || obj.window_id ? 'update_window' : 'spawn_window',
          ...obj,
        };
      }
    }

    const actionName = obj.action as ToolActionInstruction['action'];
    if (!VALID_ACTION_NAMES.has(actionName)) continue;

    const rawWindowType = (obj.windowType ?? obj.window_type ?? obj.type) as
      | string
      | undefined;
    const windowType =
      rawWindowType && VALID_WINDOW_TYPES.has(rawWindowType as InsightWindowRecord['type'])
        ? (rawWindowType as InsightWindowRecord['type'])
        : undefined;

    const windowId =
      typeof obj.windowId === 'string'
        ? obj.windowId
        : typeof obj.window_id === 'string'
          ? obj.window_id
          : typeof obj.id === 'string'
            ? obj.id
            : undefined;

    const arrangeMode = (obj.arrangeMode ?? obj.arrange_mode ?? obj.mode) as
      | ToolActionInstruction['arrangeMode']
      | undefined;

    const systemCommand = (obj.systemCommand ?? obj.system_command) as
      | ToolActionInstruction['systemCommand']
      | undefined;

    const title = typeof obj.title === 'string' ? obj.title : undefined;

    let payload = obj.payload as Record<string, unknown> | undefined;
    if ((actionName === 'spawn_window' || actionName === 'update_window') && windowType) {
      const merged: Record<string, unknown> =
        payload && typeof payload === 'object' ? { ...payload } : {};
      // Preserve top-level url if model placed it outside payload for web windows
      if (windowType === 'web' && !merged.url && typeof obj.url === 'string') {
        merged.url = obj.url;
      }
      if (!merged.kind) {
        merged.kind = windowType;
      }
      const hasUsefulFields = Object.keys(merged).length > 1;
      payload = (hasUsefulFields
        ? merged
        : normalizePayload(windowType)) as unknown as Record<string, unknown>;
    }

    normalized.push({
      action: actionName,
      ...(windowId ? { windowId } : {}),
      ...(windowType ? { windowType } : {}),
      ...(title ? { title } : {}),
      ...(arrangeMode ? { arrangeMode } : {}),
      ...(obj.resize ? { resize: obj.resize as ToolActionInstruction['resize'] } : {}),
      ...(obj.position
        ? { position: obj.position as ToolActionInstruction['position'] }
        : {}),
      ...(systemCommand ? { systemCommand } : {}),
      ...(payload ? { payload: payload as unknown as InsightPayload } : {}),
    });
  }

  return normalized;
}

function safeParseModelJson(
  raw: string,
  fallbackTranscript: string
): {
  transcript: string;
  spokenReply: string;
  actions: ToolActionInstruction[];
  ignored?: boolean;
} {
  // Strip <think>...</think> reasoning blocks emitted by local reasoning models (e.g. Qwen/DeepSeek)
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  let cleaned = withoutThink
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  // If grounded text or prose wrapped the JSON object, extract the outermost JSON object
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  try {
    const parsed = JSON.parse(cleaned) as {
      transcript?: string;
      spokenReply?: string;
      actions?: unknown;
      ignored?: boolean;
    };

    return {
      transcript: parsed.transcript || fallbackTranscript || 'Voice query',
      spokenReply:
        parsed.ignored
          ? ''
          : parsed.spokenReply ||
            'Here is what I prepared for you, Stevie.',
      actions: normalizeModelActions(parsed.actions),
      ignored: Boolean(parsed.ignored),
    };
  } catch {
    // Graceful fallback if a local model replied in plain natural text instead of strict JSON
    const plain = withoutThink.replace(/\s+/g, ' ').trim();
    return {
      transcript: fallbackTranscript || 'Voice query',
      spokenReply: plain || 'Here is what I prepared for you, Stevie.',
      actions: [],
      ignored: false,
    };
  }
}

function extractApiErrorMessage(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string; status?: string };
      message?: string;
    };
    const msg = parsed?.error?.message || parsed?.message;
    if (msg) return msg;
  } catch {
    // Non-JSON error body
  }
  return rawBody.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function sanitizeApiKey(raw: string): string {
  return raw
    .trim()
    .replace(/^(GEMINI_API_KEY|OPENAI_API_KEY)\s*=\s*/i, '')
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

async function callGeminiOrchestrator(
  req: AskAssistantRequest,
  openWindows: InsightWindowRecord[],
  config: AssistantConfig,
  conversationHistory: ConversationTurn[]
): Promise<OrchestratorResult> {
  const apiKey = sanitizeApiKey(config.geminiApiKey);
  const rawModel = config.geminiModel?.trim();
  const model =
    !rawModel || rawModel === 'gemini-2.5-flash'
      ? 'gemini-3.5-flash-lite'
      : rawModel;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const parts: Array<Record<string, unknown>> = [];

  if (req.imageBase64) {
    parts.push({
      inlineData: {
        mimeType: (req.imageMimeType || 'image/jpeg').split(';')[0].trim(),
        data: req.imageBase64,
      },
    });
  }

  const wakeNote = req.wakeWordMode
    ? '\nWAKE-WORD MODE ACTIVE: Only respond if Stevie explicitly addresses "Braga" (e.g. "Hey Braga" or "Braga"). If the audio is background noise or unrelated speech not directed at Braga, return {"ignored": true, "transcript": "", "spokenReply": "", "actions": []}.'
    : '';

  if (req.audioBase64 && !req.text) {
    // Strip codec parameters (e.g. ";codecs=opus") which Gemini rejects
    const cleanMime = (req.audioMimeType || 'audio/wav').split(';')[0].trim();
    parts.push({
      inlineData: {
        mimeType: cleanMime,
        data: req.audioBase64,
      },
    });
    parts.push({
      text: `Verbatim-transcribe Stevie's exact spoken words from the audio into the "transcript" field (never write "Voice command" or a placeholder), provide a concise "spokenReply" addressing Stevie if appropriate (never "sir"), and emit ONLY the actions Stevie actually requested.${wakeNote}\n\n${summarizeOpenWindows(
        openWindows
      )}`,
    });
  } else {
    parts.push({
      text: `USER_REQUEST: ${req.text || ''}${wakeNote}\n\n${summarizeOpenWindows(
        openWindows
      )}`,
    });
  }

  // Build multi-turn conversation history for Gemini
  const historyContents = conversationHistory.slice(-12).map((turn) => ({
    role: turn.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: turn.text }],
  }));

  const makeRequestBody = (includeSearch: boolean) =>
    JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_PROMPT }],
      },
      contents: [...historyContents, { role: 'user', parts }],
      ...(includeSearch ? { tools: [{ google_search: {} }] } : {}),
      generationConfig: {
        temperature: 0.35,
        responseMimeType: 'application/json',
      },
    });

  const useSearch = Boolean(config.webSearchEnabled) && !req.wakeWordMode;
  let res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: makeRequestBody(useSearch),
  });

  // Fallback cleanly without google_search tool if free-tier quota (429), permission (403), or tool constraint (400) blocks grounding
  if (!res.ok && useSearch && (res.status === 400 || res.status === 403 || res.status === 429)) {
    const firstErr = await res.text();
    if (
      res.status === 429 ||
      res.status === 403 ||
      /tool|search|mime|grounding/i.test(firstErr)
    ) {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: makeRequestBody(false),
      });
    } else {
      throw new Error(`Gemini API error (400): ${extractApiErrorMessage(firstErr)}`);
    }
  }

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${extractApiErrorMessage(errBody)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };

  const textOut =
    data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!textOut) {
    throw new Error('Gemini returned an empty response.');
  }

  const groundingSources: GroundingSource[] = [];
  const rawChunks = data.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seenUris = new Set<string>();
  for (const ch of rawChunks) {
    const uri = ch.web?.uri?.trim();
    if (uri && !seenUris.has(uri)) {
      seenUris.add(uri);
      groundingSources.push({
        title: ch.web?.title?.trim() || uri,
        uri,
      });
    }
  }

  const parsed = safeParseModelJson(textOut, req.text || 'Voice command');

  if (parsed.ignored) {
    return {
      transcript: '',
      spokenReply: '',
      actions: [],
      ignored: true,
      providerUsed: 'gemini',
    };
  }

  // Optional Gemini Cloud Scottish Neural TTS when selected in Settings
  let ttsAudioBase64: string | undefined;
  let ttsMimeType: string | undefined;
  if (
    config.voiceOutputEnabled &&
    config.voiceProfile === 'scottish-cloud' &&
    parsed.spokenReply
  ) {
    try {
      const ttsUrl =
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';
      const ttsRes = await fetch(ttsUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Speak in a calm, composed, natural Scottish accent using British English: ${parsed.spokenReply}`,
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Kore',
                },
              },
            },
          },
        }),
      });
      if (ttsRes.ok) {
        const ttsJson = (await ttsRes.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                inlineData?: { data?: string; mimeType?: string };
              }>;
            };
          }>;
        };
        const inline = ttsJson.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (inline?.data) {
          const mime = inline.mimeType || 'audio/L16;rate=24000';
          if (mime.toLowerCase().includes('l16') || mime.toLowerCase().includes('pcm')) {
            const pcmBuf = base64ToArrayBuffer(inline.data);
            const wavBuf = wrapPcm16AsWav(pcmBuf, 24000, 1);
            ttsAudioBase64 = arrayBufferToBase64(wavBuf);
            ttsMimeType = 'audio/wav';
          } else {
            ttsAudioBase64 = inline.data;
            ttsMimeType = mime;
          }
        }
      }
    } catch {
      // Fall back gracefully to local Scottish Piper / system UK TTS
    }
  }

  return {
    ...parsed,
    ttsAudioBase64,
    ttsMimeType,
    groundingSources: groundingSources.length > 0 ? groundingSources : undefined,
    providerUsed: 'gemini',
  };
}

function wrapPcm16AsWav(
  pcmBuffer: ArrayBuffer,
  sampleRate: number,
  channels: number
): ArrayBuffer {
  const pcmBytes = new Uint8Array(pcmBuffer);
  const wav = new ArrayBuffer(44 + pcmBytes.length);
  const view = new DataView(wav);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcmBytes.length, true);
  new Uint8Array(wav, 44).set(pcmBytes);
  return wav;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const bin = globalThis.atob(base64);
  const buffer = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return buffer;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return globalThis.btoa(binary);
}

async function callOpenAIOrchestrator(
  req: AskAssistantRequest,
  openWindows: InsightWindowRecord[],
  config: AssistantConfig,
  conversationHistory: ConversationTurn[]
): Promise<OrchestratorResult> {
  const apiKey = sanitizeApiKey(config.openaiApiKey);
  let userText = req.text?.trim() || '';

  // 1. Transcribe via Whisper if audio was sent without a pre-recognized transcript
  if (!userText && req.audioBase64) {
    const buffer = base64ToArrayBuffer(req.audioBase64);
    const mime = (req.audioMimeType || 'audio/wav').split(';')[0].trim();
    const ext = mime.includes('wav') ? 'wav' : mime.includes('mp4') ? 'm4a' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mime }), `voice.${ext}`);
    form.append('model', 'whisper-1');

    const sttRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    if (!sttRes.ok) {
      const errText = await sttRes.text();
      throw new Error(`OpenAI Whisper error (${sttRes.status}): ${extractApiErrorMessage(errText)}`);
    }
    const sttJson = (await sttRes.json()) as { text?: string };
    userText = sttJson.text?.trim() || '';
  }

  if (!userText) {
    throw new Error('Could not detect speech in audio capture.');
  }

  if (req.wakeWordMode && !/\bbraga\b/i.test(userText)) {
    return {
      transcript: '',
      spokenReply: '',
      actions: [],
      ignored: true,
      providerUsed: 'openai',
    };
  }

  // 2. Chat completion with structured JSON output + conversation memory + optional vision
  const model = config.openaiModel || 'gpt-4o-mini';
  const historyMessages = conversationHistory.slice(-12).map((turn) => ({
    role: turn.role,
    content: turn.text,
  }));

  const visionHint = req.imageBase64
    ? '\nIMAGE ATTACHED: Answer Stevie by voice only with "actions": [] unless he explicitly asked to open a window.'
    : '';
  const promptText = `USER_REQUEST: ${userText}${visionHint}\n\n${summarizeOpenWindows(openWindows)}`;
  const userMessageContent: unknown = req.imageBase64
    ? [
        { type: 'text', text: promptText },
        {
          type: 'image_url',
          image_url: {
            url: `data:${(req.imageMimeType || 'image/jpeg').split(';')[0]};base64,${req.imageBase64}`,
          },
        },
      ]
    : promptText;

  const chatRes = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.35,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        ...historyMessages,
        {
          role: 'user',
          content: userMessageContent,
        },
      ],
    }),
  });

  if (!chatRes.ok) {
    const errText = await chatRes.text();
    throw new Error(`OpenAI Chat error (${chatRes.status}): ${extractApiErrorMessage(errText)}`);
  }

  const chatJson = (await chatRes.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = chatJson.choices?.[0]?.message?.content || '';
  const parsed = safeParseModelJson(content, userText);
  parsed.transcript = userText;

  // 3. Optional Cloud Neural TTS synthesis (when Cloud Scottish Neural is selected)
  let ttsAudioBase64: string | undefined;
  let ttsMimeType: string | undefined;
  if (
    config.voiceOutputEnabled &&
    config.voiceProfile === 'scottish-cloud' &&
    parsed.spokenReply
  ) {
    try {
      const ttsRes = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini-tts',
          voice: 'coral',
          instructions:
            'Speak in a calm, composed, natural Scottish accent using British English.',
          input: parsed.spokenReply,
          speed: Math.min(1.5, Math.max(0.75, config.speechRate || 1.0)),
        }),
      });
      if (ttsRes.ok) {
        const audioBuf = await ttsRes.arrayBuffer();
        ttsAudioBase64 = arrayBufferToBase64(audioBuf);
        ttsMimeType = 'audio/mpeg';
      }
    } catch {
      // Fall back gracefully to local Scottish Piper / system UK TTS
    }
  }

  return {
    ...parsed,
    ttsAudioBase64,
    ttsMimeType,
    providerUsed: 'openai',
  };
}

export async function fetchLmStudioModels(
  baseUrl = 'http://localhost:1234/v1'
): Promise<string[]> {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/models`);
  if (!res.ok) {
    throw new Error(`LM Studio server error (${res.status}) at ${cleanBase}/models`);
  }
  const json = (await res.json()) as {
    data?: Array<{ id?: string }>;
  };
  const allIds = (json.data || [])
    .map((m) => m.id?.trim() || '')
    .filter(Boolean);
  // Put chat/instruction models first and exclude embedding-only models
  const chatModels = allIds.filter((id) => !/embed/i.test(id));
  return chatModels.length > 0 ? chatModels : allIds;
}

async function callLmStudioOrchestrator(
  req: AskAssistantRequest,
  openWindows: InsightWindowRecord[],
  config: AssistantConfig,
  conversationHistory: ConversationTurn[]
): Promise<OrchestratorResult> {
  const cleanBase = (config.lmStudioBaseUrl || 'http://localhost:1234/v1')
    .trim()
    .replace(/\/+$/, '');
  const userText = req.text?.trim() || '';

  if (!userText) {
    return {
      transcript: 'Voice capture (no speech detected)',
      spokenReply:
        'I did not catch any clear speech there, Stevie. Please try speaking again.',
      actions: [],
      providerUsed: 'lmstudio',
    };
  }

  if (req.wakeWordMode && !/\bbraga\b/i.test(userText)) {
    return {
      transcript: '',
      spokenReply: '',
      actions: [],
      ignored: true,
      providerUsed: 'lmstudio',
    };
  }

  let model = config.lmStudioModel?.trim() || '';
  if (!model) {
    const models = await fetchLmStudioModels(cleanBase);
    if (models.length === 0) {
      throw new Error(
        `No model is currently loaded in LM Studio (${cleanBase}). Load a model and start the Local Server.`
      );
    }
    model = models[0];
  }

  const historyMessages = conversationHistory.slice(-6).map((turn) => ({
    role: turn.role,
    content: turn.text,
  }));

  const visionHint = req.imageBase64
    ? '\nIMAGE ATTACHED: Answer Stevie by voice only with "actions": [] unless he explicitly asked to open a window.'
    : '';
  const promptText = `USER_REQUEST: ${userText}${visionHint}\n\n${summarizeOpenWindows(openWindows)}`;
  const isThinkingModel = /qwen|deepseek|qwq|r1|think/i.test(model);
  const systemPrompt = isThinkingModel
    ? `/no_think\n${LOCAL_SYSTEM_PROMPT}`
    : LOCAL_SYSTEM_PROMPT;
  const buildBody = (includeImage: boolean, includeNoThinkKwargs: boolean) =>
    JSON.stringify({
      model,
      temperature: 0.25,
      max_tokens: 480,
      ...(includeNoThinkKwargs && isThinkingModel
        ? { chat_template_kwargs: { enable_thinking: false } }
        : {}),
      messages: [
        { role: 'system', content: systemPrompt },
        ...historyMessages,
        {
          role: 'user',
          content:
            includeImage && req.imageBase64
              ? [
                  { type: 'text', text: promptText },
                  {
                    type: 'image_url',
                    image_url: {
                      url: `data:${(req.imageMimeType || 'image/jpeg').split(';')[0]};base64,${req.imageBase64}`,
                    },
                  },
                ]
              : promptText,
        },
      ],
    });

  let chatRes = await fetch(`${cleanBase}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: buildBody(Boolean(req.imageBase64), true),
  });

  // Retry cleanly without optional chat_template_kwargs or image_url if the local server rejects them
  if (!chatRes.ok && chatRes.status === 400) {
    chatRes = await fetch(`${cleanBase}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: buildBody(false, false),
    });
  }

  if (!chatRes.ok) {
    const errText = await chatRes.text();
    throw new Error(
      `LM Studio error (${chatRes.status}): ${extractApiErrorMessage(errText)}`
    );
  }

  const chatJson = (await chatRes.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = chatJson.choices?.[0]?.message?.content || '';
  if (!content.trim()) {
    throw new Error('LM Studio returned an empty response.');
  }

  const parsed = safeParseModelJson(content, userText);
  parsed.transcript = userText;
  // Prevent Vision Q&A ("what do you see / what's on my screen") from spawning unsolicited web/photo windows
  if (
    req.imageBase64 &&
    !/\b(open|spawn|create|show\s+me\s+a\s+window|chart|notes|code)\b/i.test(userText)
  ) {
    parsed.actions = parsed.actions.filter((a) => a.action !== 'spawn_window');
  }
  return {
    ...parsed,
    providerUsed: 'lmstudio',
  };
}

/**
 * Built-in zero-key multi-window synthesizer so users can test multi-window voice
 * flows immediately before entering a Gemini or OpenAI API key.
 */
function runDemoInsightEngine(
  queryText: string,
  openWindows: InsightWindowRecord[]
): OrchestratorResult {
  const transcript = queryText.trim();
  if (!transcript) {
    return {
      transcript: 'Voice capture (no transcript)',
      spokenReply:
        'I heard your microphone, but offline speech transcription requires a Google Gemini or OpenAI API key in Settings. You can type a directive below or use a quick preset.',
      actions: [],
      providerUsed: 'demo',
    };
  }
  const q = transcript.toLowerCase();

  // Case 0A: Live Webcam / Camera window
  if (/\b(webcam|camera|cam view|video feed|mirror)\b/.test(q)) {
    const webcamPayload: WebcamPayload = {
      kind: 'webcam',
      label: 'Live Optical Feed',
      mirrored: true,
    };
    return {
      transcript,
      spokenReply: 'Opening your live webcam feed now, Stevie.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'webcam',
          title: 'Live Webcam Feed',
          payload: webcamPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case 0B: Live PC Telemetry / Diagnostics
  if (/\b(telemetry|cpu|ram|memory usage|system stats|diagnostics|disk space|pc health)\b/.test(q)) {
    const telemetryPayload: TelemetryPayload = {
      kind: 'telemetry',
      focus: 'overview',
      refreshIntervalMs: 2000,
    };
    return {
      transcript,
      spokenReply: 'Bringing up your live PC telemetry and system diagnostics, Stevie.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'telemetry',
          title: 'Live PC Telemetry',
          payload: telemetryPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case 0C: Timers & Stopwatch
  if (/\b(timer|countdown|stopwatch|pomodoro|alarm)\b/.test(q)) {
    const minMatch = q.match(/(\d+)\s*(?:min|minute|minutes)\b/);
    const secMatch = q.match(/(\d+)\s*(?:sec|second|seconds)\b/);
    const hrMatch = q.match(/(\d+)\s*(?:hr|hour|hours)\b/);
    const isStopwatch = q.includes('stopwatch');
    const durationSec =
      (hrMatch ? Number(hrMatch[1]) * 3600 : 0) +
      (minMatch ? Number(minMatch[1]) * 60 : 0) +
      (secMatch ? Number(secMatch[1]) : 0) || (q.includes('pomodoro') ? 1500 : 300);

    const labelMatch = transcript.match(/(?:for|named|called)\s+([a-zA-Z0-9\s-]{2,28})/i);
    const label = isStopwatch
      ? 'Stopwatch'
      : labelMatch?.[1]?.trim() || (q.includes('pomodoro') ? 'Pomodoro Focus' : 'Countdown Timer');

    const timerPayload: TimerPayload = {
      kind: 'timer',
      timers: [
        {
          id: `timer-${Date.now()}`,
          label,
          durationSec: isStopwatch ? 0 : durationSec,
          remainingSec: isStopwatch ? 0 : durationSec,
          running: true,
          mode: isStopwatch ? 'stopwatch' : 'countdown',
        },
      ],
    };
    const minsLabel = Math.floor(durationSec / 60);
    const secsLabel = durationSec % 60;
    const spokenDuration =
      minsLabel > 0
        ? `${minsLabel} minute${minsLabel === 1 ? '' : 's'}${secsLabel ? ` and ${secsLabel} seconds` : ''}`
        : `${secsLabel} seconds`;

    return {
      transcript,
      spokenReply: isStopwatch
        ? 'Started a live stopwatch window for you, Stevie.'
        : `Set a ${spokenDuration} timer for ${label}, Stevie.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'timer',
          title: `Timer // ${label}`,
          payload: timerPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case 0D: Embedded Web Window
  const urlMatch = transcript.match(/https?:\/\/[^\s]+/i);
  if (
    urlMatch ||
    /\b(bbc|wikipedia|weather|met office|website|browse|web view|webpage)\b/.test(q)
  ) {
    const url = urlMatch
      ? urlMatch[0]
      : q.includes('bbc')
        ? 'https://www.bbc.co.uk/sport'
        : q.includes('weather') || q.includes('met office')
          ? 'https://www.metoffice.gov.uk/weather/forecast/gcvwr3z3q'
          : 'https://en.wikipedia.org/wiki/Edinburgh';
    const webPayload: WebPayload = {
      kind: 'web',
      url,
      description: `Live web window for ${url}`,
    };
    return {
      transcript,
      spokenReply: `Opening ${url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]} in a floating web window, Stevie.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'web',
          title: `Web // ${url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}`,
          payload: webPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case 0E: Safe Windows App / Folder / Media Control
  const launchAppMatch = q.match(
    /\b(?:open|launch|start)\s+(chrome|edge|notepad|calculator|explorer|terminal|powershell|vscode|vs code|spotify|settings|task manager)\b/
  );
  if (launchAppMatch) {
    const rawTarget = launchAppMatch[1];
    const target =
      rawTarget === 'vs code'
        ? 'vscode'
        : rawTarget === 'task manager'
          ? 'taskmgr'
          : rawTarget;
    return {
      transcript,
      spokenReply: `Ready to launch ${rawTarget}, Stevie.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: {
            command: 'launch_app',
            target,
            label: rawTarget,
          },
        },
      ],
      providerUsed: 'demo',
    };
  }

  const folderMatch = q.match(
    /\bopen\s+(?:my\s+)?(downloads|documents|desktop|pictures|music|videos|home)\b/
  );
  if (folderMatch) {
    const folder = folderMatch[1];
    return {
      transcript,
      spokenReply: `Ready to open your ${folder} folder, Stevie.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: {
            command: 'open_folder',
            target: folder,
            label: folder,
          },
        },
      ],
      providerUsed: 'demo',
    };
  }

  if (/\b(mute|unmute|volume up|volume down|turn volume|pause music|play music|next track)\b/.test(q)) {
    const target = q.includes('mute')
      ? 'volume_mute'
      : q.includes('down')
        ? 'volume_down'
        : q.includes('up')
          ? 'volume_up'
          : q.includes('next')
            ? 'next_track'
            : 'play_pause';
    return {
      transcript,
      spokenReply: `Ready to adjust system media controls, Stevie.`,
      actions: [
        {
          action: 'system_command',
          systemCommand: {
            command: 'media_control',
            target,
            label: target.replace('_', ' '),
          },
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case A: Follow-up modifying an open chart (e.g. "add hydroelectric to that chart")
  const existingChart = [...openWindows].reverse().find((w) => w.type === 'chart');
  if (
    existingChart &&
    existingChart.payload.kind === 'chart' &&
    /\b(add|include|append|update)\b/.test(q) &&
    /\b(chart|graph|hydro|geothermal|battery|data)\b/.test(q)
  ) {
    const prev = existingChart.payload;
    const primaryKey = prev.series[0]?.key || 'value';
    const secondaryKey = prev.series[1]?.key;
    const newLabel = q.includes('geothermal')
      ? 'Geothermal'
      : q.includes('battery')
        ? 'Solar + Storage'
        : 'Hydroelectric';
    const alreadyHas = prev.data.some(
      (d) => d.label.toLowerCase() === newLabel.toLowerCase()
    );
    const updatedData = alreadyHas
      ? prev.data
      : [
          ...prev.data,
          {
            label: newLabel,
            [primaryKey]: newLabel === 'Hydroelectric' ? 52 : 68,
            ...(secondaryKey ? { [secondaryKey]: 84 } : {}),
          },
        ];

    const updatedPayload: ChartPayload = {
      ...prev,
      data: updatedData,
      takeaway: `Updated comparison with ${newLabel} added alongside existing benchmarks.`,
    };

    return {
      transcript,
      spokenReply: `I've updated "${existingChart.title}" in place with ${newLabel} benchmark data.`,
      actions: [
        {
          action: 'update_window',
          windowId: existingChart.id,
          windowType: 'chart',
          title: existingChart.title,
          payload: updatedPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case B: Semiconductor / AI Hardware / GPU / Market Comparison
  if (/\b(nvidia|amd|intel|gpu|chip|semiconductor|revenue|margin|stock|market)\b/.test(q)) {
    const chartPayload: ChartPayload = {
      kind: 'chart',
      chartType: 'bar',
      subtitle: 'Data Centre Revenue ($B) & Gross Margin (%) Comparison',
      unit: '',
      kpis: [
        { label: 'Data Centre Leader', value: 'NVIDIA', delta: '+112% YoY', trend: 'up' },
        { label: 'Peak Gross Margin', value: '75.2%', delta: 'Industry High', trend: 'up' },
        { label: 'AI Accelerator TAM', value: '$400B+', delta: '2027 Proj.', trend: 'up' },
      ],
      series: [
        { key: 'revenue', name: 'Quarterly DC Revenue ($B)' },
        { key: 'margin', name: 'Gross Margin (%)' },
      ],
      data: [
        { label: 'NVIDIA', revenue: 35.6, margin: 75 },
        { label: 'AMD', revenue: 3.9, margin: 54 },
        { label: 'Intel', revenue: 3.4, margin: 41 },
        { label: 'Custom ASICs', revenue: 6.8, margin: 62 },
      ],
      takeaway:
        'Full-stack software lock-in (CUDA + NVLink) sustains a 20+ point gross margin premium over merchant silicon rivals.',
    };

    const researchPayload: ResearchPayload = {
      kind: 'research',
      category: 'Semiconductor Intelligence',
      executiveSummary:
        'Data centre compute spending has shifted structurally toward rack-scale accelerated clusters. Whilst NVIDIA dominates training workloads, AMD MI325/MI350 and hyperscaler custom ASICs are capturing inference cost-efficiency share.',
      metrics: [
        { label: 'Training Share', value: '~88% NVDA' },
        { label: 'Inference Growth', value: '48% CAGR' },
        { label: 'Memory Bottleneck', value: 'HBM3e / HBM4' },
      ],
      sections: [
        {
          heading: 'Competitive Moat & Interconnect',
          body: 'Cluster-level networking (InfiniBand / Ultra Ethernet) and compiler maturity now matter more than single-chip FLOPS.',
          bullets: [
            'CUDA ecosystem reduces enterprise migration appetite for training pipelines.',
            'AMD ROCm open-source advances are narrowing gaps on PyTorch & vLLM inference.',
            'Hyperscalers deploy in-house silicon (TPU, Trainium) to cap TCO on internal workloads.',
          ],
        },
      ],
      comparisonTable: {
        headers: ['Architecture', 'Flagship Platform', 'HBM Capacity', 'Primary Strength'],
        rows: [
          ['NVIDIA Blackwell', 'GB200 NVL72', '192 GB HBM3e', 'Rack-scale training & reasoning'],
          ['AMD Instinct', 'MI325X / MI355X', '256 GB HBM3e', 'Memory capacity per dollar for LLMs'],
          ['Intel Xeon / Gaudi', 'Gaudi 3 + Granite Rapids', '128 GB HBM2e', 'Enterprise hybrid CPU+AI TCO'],
        ],
      },
      tags: ['Semiconductors', 'AI Infrastructure', 'Margins'],
    };

    return {
      transcript,
      spokenReply:
        'I opened two windows for you: a revenue and margin chart comparing NVIDIA, AMD, and Intel, alongside a strategic breakdown of their AI hardware architectures.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'chart',
          title: 'AI Silicon Revenue & Gross Margins',
          payload: chartPayload,
        },
        {
          action: 'spawn_window',
          windowType: 'research',
          title: 'Semiconductor Competitive Landscape Brief',
          payload: researchPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case C: Software Engineering / Code / Architecture / WebRTC / Python / TypeScript
  if (
    /\b(code|python|typescript|react|rust|webrtc|api|algorithm|sql|script|async|function|architecture|websocket)\b/.test(
      q
    )
  ) {
    const isPython = q.includes('python');
    const codePayload: CodePayload = {
      kind: 'code',
      language: isPython ? 'python' : 'typescript',
      filename: isPython ? 'realtime_pipeline.py' : 'realtimeVoiceStream.ts',
      explanation: isPython
        ? 'Asynchronous producer-consumer pipeline using asyncio.Queue with backpressure control and graceful cancellation.'
        : 'Low-latency bidirectional WebSocket stream controller with exponential backoff, audio chunk queueing, and typed event dispatch.',
      code: isPython
        ? `import asyncio
from dataclasses import dataclass

@dataclass(slots=True)
class AudioFrame:
    seq: int
    pcm_bytes: bytes
    rms_db: float

async def vad_stream_worker(queue: asyncio.Queue[AudioFrame]) -> None:
    silence_run = 0
    utterance: list[bytes] = []

    while True:
        frame = await queue.get()
        try:
            if frame.rms_db > -38.0:
                utterance.append(frame.pcm_bytes)
                silence_run = 0
            elif utterance:
                silence_run += 1
                if silence_run >= 12:  # ~360ms trailing silence
                    payload = b"".join(utterance)
                    utterance.clear()
                    await dispatch_utterance(payload)
        finally:
            queue.task_done()

async def dispatch_utterance(audio: bytes) -> None:
    print(f"Dispatching {len(audio):,} bytes to cloud inference")`
        : `export interface StreamFrame {
  sequence: number;
  pcm16: Int16Array;
  rmsEnergy: number;
}

export class VoiceStreamSession {
  private ws: WebSocket | null = null;
  private outbox: ArrayBuffer[] = [];

  connect(endpoint: string, onInsight: (msg: unknown) => void): void {
    this.ws = new WebSocket(endpoint);
    this.ws.binaryType = 'arraybuffer';

    this.ws.onopen = () => {
      while (this.outbox.length > 0) {
        const frame = this.outbox.shift()!;
        this.ws?.send(frame);
      }
    };

    this.ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        onInsight(JSON.parse(ev.data));
      }
    };
  }

  pushAudio(frame: StreamFrame): void {
    const buffer = frame.pcm16.buffer as ArrayBuffer;
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(buffer);
    } else {
      this.outbox.push(buffer);
    }
  }
}`,
      highlights: [
        {
          line: isPython ? 'slots=True & asyncio.Queue' : 'binaryType = "arraybuffer"',
          note: 'Avoids serialisation overhead on high-frequency 16kHz audio frames.',
        },
        {
          line: isPython ? 'silence_run >= 12' : 'outbox buffer queue',
          note: 'Prevents dropped initial syllables while handshake or VAD settles.',
        },
      ],
    };

    const archResearch: ResearchPayload = {
      kind: 'research',
      category: 'System Design Brief',
      executiveSummary:
        'Real-time interactive pipelines perform best when audio capture, VAD endpointing, and UI hydration run decoupled from network I/O bursts.',
      metrics: [
        { label: 'Target Turn Latency', value: '< 450 ms' },
        { label: 'Audio Frame Cadence', value: '20–30 ms' },
        { label: 'Backpressure Bound', value: '64 frames' },
      ],
      sections: [
        {
          heading: 'Key Architectural Trade-offs',
          body: 'Local endpointing avoids continuous cloud ingress costs while keeping perceived responsiveness high.',
          bullets: [
            'Pre-roll ring buffers (250ms) preserve the first consonant before VAD triggers.',
            'Structured JSON tool calls separate concise spoken output from dense visual payloads.',
          ],
        },
      ],
      tags: ['Architecture', isPython ? 'Python Async' : 'TypeScript', 'Low Latency'],
    };

    return {
      transcript,
      spokenReply: `I've opened an annotated ${
        isPython ? 'Python' : 'TypeScript'
      } implementation window along with a system design brief covering latency and backpressure trade-offs.`,
      actions: [
        {
          action: 'spawn_window',
          windowType: 'code',
          title: isPython ? 'Async Voice Pipeline (Python)' : 'Realtime Stream Controller (TS)',
          payload: codePayload,
        },
        {
          action: 'spawn_window',
          windowType: 'research',
          title: 'Low-Latency Pipeline Architecture',
          payload: archResearch,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case D: Notes / Tasks / Checklist / Planning
  if (/\b(note|notes|checklist|todo|task|plan|agenda|action item|remind|scratchpad)\b/.test(q)) {
    const existingNotes = [...openWindows].reverse().find((w) => w.type === 'notes');
    const notesPayload: NotesPayload = {
      kind: 'notes',
      summary: 'Voice-captured action plan & editable desktop scratchpad',
      markdownBody:
        existingNotes && existingNotes.payload.kind === 'notes'
          ? `${existingNotes.payload.markdownBody}\n\n• Added via voice: "${transcript}"`
          : `Captured from voice request: "${transcript}"\nYou can check off items below, edit text directly, or ask Braga by voice to append new takeaways.`,
      items:
        existingNotes && existingNotes.payload.kind === 'notes'
          ? [
              ...existingNotes.payload.items,
              {
                id: `item-${Date.now()}`,
                text: transcript.replace(/^(add|take|create)\s+(a\s+)?(note|task)\s*(to\s+)?/i, ''),
                checked: false,
                isTask: true,
              },
            ]
          : [
              {
                id: 'task-1',
                text: 'Review primary priorities and block 90-minute deep-work window',
                checked: false,
                isTask: true,
              },
              {
                id: 'task-2',
                text: 'Pin reference insight windows on secondary monitor region',
                checked: false,
                isTask: true,
              },
              {
                id: 'task-3',
                text: 'Configure Gemini or OpenAI API key in Braga Settings for live queries',
                checked: false,
                isTask: true,
              },
            ],
    };

    if (existingNotes) {
      return {
        transcript,
        spokenReply: `Added that item directly to your open "${existingNotes.title}" scratchpad.`,
        actions: [
          {
            action: 'update_window',
            windowId: existingNotes.id,
            windowType: 'notes',
            title: existingNotes.title,
            payload: notesPayload,
          },
        ],
        providerUsed: 'demo',
      };
    }

    return {
      transcript,
      spokenReply:
        'I opened a live editable notes and action-item window. You can check items off or dictate additions anytime.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'notes',
          title: 'Action Plan & Voice Scratchpad',
          payload: notesPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case E: Clean Energy / Power Generation Economics (only on explicit energy keywords)
  const isEnergy = /\b(solar|wind|nuclear|energy|electricity|climate|lcoe|hydroelectric|grid)\b/.test(
    q
  );
  if (isEnergy) {
    const chartPayload: ChartPayload = {
      kind: 'chart',
      chartType: 'bar',
      subtitle: 'Levelised Cost of Electricity ($/MWh) vs. Grid Capacity Factor (%)',
      unit: '$/MWh',
      kpis: [
        { label: 'Lowest Marginal LCOE', value: '$36/MWh', delta: 'Utility Solar', trend: 'down' },
        { label: 'Highest Reliability', value: '92.5%', delta: 'Nuclear Baseload', trend: 'up' },
        { label: 'Firming Storage Adder', value: '+$28/MWh', delta: '4-hr LiFePO4', trend: 'neutral' },
      ],
      series: [
        { key: 'lcoe', name: 'Unsubsidised LCOE ($/MWh)' },
        { key: 'capacityFactor', name: 'Capacity Factor (%)' },
      ],
      data: [
        { label: 'Utility Solar', lcoe: 36, capacityFactor: 26 },
        { label: 'Onshore Wind', lcoe: 40, capacityFactor: 39 },
        { label: 'Combined Gas', lcoe: 62, capacityFactor: 64 },
        { label: 'Offshore Wind', lcoe: 84, capacityFactor: 47 },
        { label: 'Adv. Nuclear', lcoe: 98, capacityFactor: 93 },
      ],
      takeaway:
        'Utility solar and onshore wind lead on raw MWh cost, whilst nuclear and firm dispatchable sources command higher LCOE in exchange for >90% 24/7 capacity factors.',
    };

    const researchPayload: ResearchPayload = {
      kind: 'research',
      category: 'Energy Economics Brief',
      executiveSummary:
        'Evaluating generation sources strictly on unsubsidised LCOE hides grid integration and firming expenses. Optimal modern grid portfolios pair low-cost variable renewables with 4–8 hour battery storage and clean firm baseload.',
      metrics: [
        { label: 'Solar 10-Yr Cost Drop', value: '-68%' },
        { label: 'Battery Pack Benchmark', value: '$98/kWh' },
        { label: '24/7 Data Centre Demand', value: '+15% YoY' },
      ],
      sections: [
        {
          heading: 'Dispatchability vs. Marginal Cost',
          body: 'Variable renewables minimise daytime wholesale prices, whereas nuclear and geothermal anchor winter peak and overnight reliability.',
          bullets: [
            'Try saying: "Add hydroelectric to that chart" to see live in-place window updates.',
            'Co-located battery storage raises effective solar dispatch into evening peak ramps.',
          ],
        },
      ],
      comparisonTable: {
        headers: ['Source', 'Build Timeline', 'Land Footprint', 'Grid Role'],
        rows: [
          ['Utility Solar', '12–18 mos', 'High', 'Daytime bulk + storage pairing'],
          ['Onshore Wind', '18–24 mos', 'Moderate (dual-use)', 'Evening & seasonal complement'],
          ['Nuclear (Gen III+/SMR)', '60–96 mos', 'Very Compact', 'Zero-carbon 24/7 firm baseload'],
        ],
      },
      tags: ['LCOE', 'Grid Economics', 'Clean Energy'],
    };

    return {
      transcript,
      spokenReply:
        'I opened a cost and capacity-factor chart alongside an energy economics brief comparing solar, wind, gas, and nuclear.',
      actions: [
        {
          action: 'spawn_window',
          windowType: 'chart',
          title: 'Generation LCOE & Capacity Factors',
          payload: chartPayload,
        },
        {
          action: 'spawn_window',
          windowType: 'research',
          title: 'Clean Energy Trade-Off Analysis',
          payload: researchPayload,
        },
      ],
      providerUsed: 'demo',
    };
  }

  // Case F: Tailored General Topic Multi-Window Response
  const topicTitle =
    transcript.length > 44 ? `${transcript.slice(0, 42).trim()}…` : transcript;

  const generalResearch: ResearchPayload = {
    kind: 'research',
    category: 'Insight Brief (Demo Mode)',
    executiveSummary: `Structured synthesis for "${transcript}". Connect your Google Gemini or OpenAI API key in Settings (gear icon) to unlock live real-time cloud reasoning across any question while using this exact multi-window workspace.`,
    metrics: [
      { label: 'Workspace Mode', value: 'Multi-Window' },
      { label: 'Provider', value: 'Local Demo' },
      { label: 'Voice Pipeline', value: 'Ready' },
    ],
    sections: [
      {
        heading: 'Key Analytical Dimensions',
        body: `Braga automatically decomposes complex prompts like "${transcript}" into visual cards rather than forcing you to listen to long voice monologues.`,
        bullets: [
          'Pin any window Always-on-Top while working in other Windows apps.',
          'Try asking about semiconductor margins, clean energy costs, Python/TypeScript code, or voice action notes.',
          'Open Settings to enter a Gemini or OpenAI API key for live AI answers on any topic.',
        ],
      },
    ],
    tags: ['Braga Preview', 'Multi-Window', 'Voice Assistant'],
  };

  const companionNotes: NotesPayload = {
    kind: 'notes',
    summary: `Follow-up scratchpad for: ${topicTitle}`,
    markdownBody: `Topic explored: ${transcript}\n\nUse this companion scratchpad to jot notes or dictate follow-up tasks by voice.`,
    items: [
      {
        id: `note-${Date.now()}-1`,
        text: `Explore deeper quantitative metrics on "${topicTitle}"`,
        checked: false,
        isTask: true,
      },
      {
        id: `note-${Date.now()}-2`,
        text: 'Add Gemini or OpenAI API key in Settings for live cloud answers',
        checked: false,
        isTask: true,
      },
    ],
  };

  return {
    transcript,
    spokenReply: `I've opened an insight brief and a companion scratchpad for "${topicTitle}". Add a Gemini or OpenAI key in Settings anytime for live cloud answers.`,
    actions: [
      {
        action: 'spawn_window',
        windowType: 'research',
        title: `Brief: ${topicTitle}`,
        payload: generalResearch,
      },
      {
        action: 'spawn_window',
        windowType: 'notes',
        title: `Notes: ${topicTitle}`,
        payload: companionNotes,
      },
    ],
    providerUsed: 'demo',
  };
}

/**
 * Main entry point shared by Electron Main Process and Browser Preview Bridge.
 */
export async function processAssistantQuery(
  req: AskAssistantRequest,
  openWindows: InsightWindowRecord[],
  config: AssistantConfig,
  conversationHistory: ConversationTurn[] = []
): Promise<OrchestratorResult> {
  // 1. Check instant local voice window-control commands first
  if (req.text) {
    const direct = matchDirectWindowCommand(req.text, openWindows);
    if (direct) return direct;
  }

  // 2. Determine active provider based on config and available keys
  const hasGemini = Boolean(config.geminiApiKey?.trim());
  const hasOpenAI = Boolean(config.openaiApiKey?.trim());

  let targetProvider: AIProvider = config.provider;
  if (targetProvider === 'gemini' && !hasGemini) {
    targetProvider = hasOpenAI ? 'openai' : 'demo';
  } else if (targetProvider === 'openai' && !hasOpenAI) {
    targetProvider = hasGemini ? 'gemini' : 'demo';
  }

  try {
    if (targetProvider === 'lmstudio') {
      return await callLmStudioOrchestrator(req, openWindows, config, conversationHistory);
    }
    if (targetProvider === 'gemini') {
      return await callGeminiOrchestrator(req, openWindows, config, conversationHistory);
    }
    if (targetProvider === 'openai') {
      return await callOpenAIOrchestrator(req, openWindows, config, conversationHistory);
    }
    return runDemoInsightEngine(req.text || '', openWindows);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const spokenHint =
      targetProvider === 'lmstudio'
        ? 'Could not reach your LM Studio local server. Please check that it is running on port 1234.'
        : 'Cloud AI returned an error. Please check the diagnostic banner and your API key in Settings.';
    return {
      transcript: req.text?.trim() || 'Voice query',
      spokenReply: spokenHint,
      actions: [],
      providerUsed: targetProvider,
      error: message,
    };
  }
}

export function normalizePayload(
  windowType: InsightWindowRecord['type'],
  rawPayload?: InsightPayload
): InsightPayload {
  if (rawPayload && rawPayload.kind === windowType) {
    return rawPayload;
  }
  if (windowType === 'webcam') {
    return {
      kind: 'webcam',
      label: 'Live Optical Feed',
      mirrored: true,
    };
  }
  if (windowType === 'web') {
    return {
      kind: 'web',
      url: 'https://www.bbc.co.uk',
      description: 'Embedded Web Window',
    };
  }
  if (windowType === 'telemetry') {
    return {
      kind: 'telemetry',
      focus: 'overview',
      refreshIntervalMs: 2000,
    };
  }
  if (windowType === 'timer') {
    return {
      kind: 'timer',
      timers: [
        {
          id: `timer-${Date.now()}`,
          label: 'Countdown Timer',
          durationSec: 300,
          remainingSec: 300,
          running: true,
          mode: 'countdown',
        },
      ],
    };
  }
  if (windowType === 'chart') {
    return {
      kind: 'chart',
      chartType: 'bar',
      subtitle: 'Generated Metric Comparison',
      kpis: [],
      series: [{ key: 'value', name: 'Value' }],
      data: [{ label: 'Sample', value: 100 }],
      takeaway: 'Quantitative comparison generated by Braga.',
    };
  }
  if (windowType === 'code') {
    return {
      kind: 'code',
      language: 'typescript',
      filename: 'snippet.ts',
      explanation: 'Code snippet generated by Braga.',
      code: '// Ready',
    };
  }
  if (windowType === 'notes') {
    return {
      kind: 'notes',
      summary: 'Scratchpad',
      markdownBody: '',
      items: [],
    };
  }
  return {
    kind: 'research',
    category: 'Insight Brief',
    executiveSummary: 'Structured analysis prepared by Braga.',
    sections: [],
  };
}
