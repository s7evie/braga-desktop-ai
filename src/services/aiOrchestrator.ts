import type {
  AIProvider,
  AskAssistantRequest,
  AssistantConfig,
  ChartPayload,
  CodePayload,
  InsightPayload,
  InsightWindowRecord,
  NotesPayload,
  ResearchPayload,
  ToolActionInstruction,
} from '../types/assistant';

export interface OrchestratorResult {
  transcript: string;
  spokenReply: string;
  actions: ToolActionInstruction[];
  ttsAudioBase64?: string;
  ttsMimeType?: string;
  providerUsed: AIProvider;
  error?: string;
}

const SYSTEM_PROMPT = `You are Braga, a sophisticated, composed, JARVIS-inspired voice-interactive personal AI assistant running on the user's PC desktop HUD. You answer questions with crisp, intelligent spoken responses while opening dedicated floating insight windows on top of your tactical desktop display.

CRITICAL BEHAVIOR RULES:
1. Keep "spokenReply" to 1 or 2 natural, articulate sentences (max ~35 words) in a calm, capable personal-assistant tone. NEVER read tables, raw code, or long bullet lists aloud—tell the user what insight windows you have brought up on screen and deliver the headline insight.
2. Whenever a user asks an analytical, comparative, technical, or planning question, spawn 1 to 3 complementary floating windows via the "actions" array so they get rich visual depth:
   - Use "chart" for metrics, market/cost comparisons, benchmarks, timelines, or numerical breakdowns.
   - Use "research" for deep explanations, executive briefs, pros/cons, and structured comparison tables.
   - Use "code" for programming examples, CLI scripts, architecture patterns, or configuration files.
   - Use "notes" for action items, checklists, meeting/study scratchpads, or persistent takeaways.
3. If the user refers to an already-open window (check CURRENT_OPEN_WINDOWS), use "update_window" with its "windowId" to refine or add data to it, or "close_window" / "arrange_windows" if they ask to manage windows.
4. Always return STRICT valid JSON matching this schema (no markdown fences):
{
  "transcript": "Exact user question (transcribed if audio was provided)",
  "spokenReply": "Short spoken response from Braga for TTS",
  "actions": [
    {
      "action": "spawn_window" | "update_window" | "close_window" | "arrange_windows",
      "windowId": "required only for update_window or close_window",
      "windowType": "chart" | "research" | "code" | "notes",
      "title": "Clear concise window title",
      "arrangeMode": "tile" | "cascade" | "closeAll" | "minimizeAll",
      "payload": { ... }
    }
  ]
}

PAYLOAD SCHEMAS BY windowType:
- For "chart":
  {
    "kind": "chart",
    "chartType": "bar" | "line" | "breakdown",
    "subtitle": "Context & units",
    "unit": "$/MWh" | "%" | "ms" | "$B" | "",
    "kpis": [{ "label": "Top Metric", "value": "42%", "delta": "+6.2% YoY", "trend": "up" | "down" | "neutral" }],
    "series": [{ "key": "value", "name": "Primary Series" }, { "key": "secondary", "name": "Optional Second Series" }],
    "data": [{ "label": "Category A", "value": 42, "secondary": 30 }],
    "takeaway": "One-sentence analytical insight underneath the chart."
  }
- For "research":
  {
    "kind": "research",
    "category": "Domain Tag",
    "executiveSummary": "2-3 sentence synthesis answering the core question.",
    "metrics": [{ "label": "Key Stat", "value": "Value" }],
    "sections": [{ "heading": "Section Title", "body": "Concise analysis.", "bullets": ["Point 1", "Point 2"] }],
    "comparisonTable": { "headers": ["Dimension", "Option A", "Option B"], "rows": [["Latency", "12ms", "45ms"]] },
    "tags": ["Tag1", "Tag2"]
  }
- For "code":
  {
    "kind": "code",
    "language": "typescript" | "python" | "rust" | "bash" | "sql",
    "filename": "example.ts",
    "explanation": "Why this implementation works and key trade-offs.",
    "code": "// Full clean runnable snippet\\n...",
    "highlights": [{ "line": "Key construct", "note": "What it does" }]
  }
- For "notes":
  {
    "kind": "notes",
    "summary": "Brief context for this scratchpad",
    "markdownBody": "Editable notes paragraph or summary...",
    "items": [{ "id": "item-1", "text": "Actionable checklist item", "checked": false, "isTask": true }]
  }`;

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
            : { itemCount: w.payload.items.length },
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
  const q = rawText.trim().toLowerCase();
  if (!q) return null;

  if (
    /^(tile|arrange|organize|grid|align)\s+(all\s+)?(the\s+)?windows?$/i.test(q) ||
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

  if (/^(minimize|hide)\s+(all|every)\s*(windows?)?$/i.test(q)) {
    return {
      transcript: rawText,
      spokenReply: 'Minimized all floating windows to the dock.',
      actions: [{ action: 'arrange_windows', arrangeMode: 'minimizeAll' }],
      providerUsed: 'demo',
    };
  }

  const closeSpecific = q.match(/^close\s+(?:the\s+)?(chart|research|code|notes?)\s+window$/i);
  if (closeSpecific) {
    const targetType = closeSpecific[1].startsWith('note')
      ? 'notes'
      : (closeSpecific[1] as InsightWindowRecord['type']);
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

function safeParseModelJson(
  raw: string,
  fallbackTranscript: string
): { transcript: string; spokenReply: string; actions: ToolActionInstruction[] } {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  const parsed = JSON.parse(cleaned) as {
    transcript?: string;
    spokenReply?: string;
    actions?: ToolActionInstruction[];
  };

  return {
    transcript: parsed.transcript || fallbackTranscript || 'Voice query',
    spokenReply:
      parsed.spokenReply ||
      'Here are the insights I prepared across your workspace.',
    actions: Array.isArray(parsed.actions) ? parsed.actions : [],
  };
}

async function callGeminiOrchestrator(
  req: AskAssistantRequest,
  openWindows: InsightWindowRecord[],
  config: AssistantConfig
): Promise<OrchestratorResult> {
  const model = config.geminiModel || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(config.geminiApiKey.trim())}`;

  const parts: Array<Record<string, unknown>> = [];

  if (req.audioBase64 && !req.text) {
    parts.push({
      inlineData: {
        mimeType: req.audioMimeType || 'audio/webm',
        data: req.audioBase64,
      },
    });
    parts.push({
      text: `Transcribe the user's spoken request into "transcript", provide a concise "spokenReply", and emit appropriate multi-window "actions".\n\n${summarizeOpenWindows(
        openWindows
      )}`,
    });
  } else {
    parts.push({
      text: `USER_REQUEST: ${req.text || ''}\n\n${summarizeOpenWindows(openWindows)}`,
    });
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_PROMPT }],
      },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.35,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errBody.slice(0, 220)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const textOut =
    data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!textOut) {
    throw new Error('Gemini returned an empty response.');
  }

  const parsed = safeParseModelJson(textOut, req.text || 'Voice command');
  return {
    ...parsed,
    providerUsed: 'gemini',
  };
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
  config: AssistantConfig
): Promise<OrchestratorResult> {
  const apiKey = config.openaiApiKey.trim();
  let userText = req.text?.trim() || '';

  // 1. Transcribe via Whisper if audio was sent without a pre-recognized transcript
  if (!userText && req.audioBase64) {
    const buffer = base64ToArrayBuffer(req.audioBase64);
    const mime = req.audioMimeType || 'audio/webm';
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('wav') ? 'wav' : 'webm';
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
      throw new Error(`OpenAI Whisper error (${sttRes.status}): ${errText.slice(0, 200)}`);
    }
    const sttJson = (await sttRes.json()) as { text?: string };
    userText = sttJson.text?.trim() || '';
  }

  if (!userText) {
    throw new Error('Could not detect speech in audio capture.');
  }

  // 2. Chat completion with structured JSON output
  const model = config.openaiModel || 'gpt-4o-mini';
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
        {
          role: 'user',
          content: `USER_REQUEST: ${userText}\n\n${summarizeOpenWindows(openWindows)}`,
        },
      ],
    }),
  });

  if (!chatRes.ok) {
    const errText = await chatRes.text();
    throw new Error(`OpenAI Chat error (${chatRes.status}): ${errText.slice(0, 200)}`);
  }

  const chatJson = (await chatRes.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = chatJson.choices?.[0]?.message?.content || '';
  const parsed = safeParseModelJson(content, userText);
  parsed.transcript = userText;

  // 3. Optional Neural TTS synthesis
  let ttsAudioBase64: string | undefined;
  let ttsMimeType: string | undefined;
  if (config.voiceOutputEnabled && parsed.spokenReply) {
    try {
      const ttsRes = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'tts-1',
          voice: 'nova',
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
      // Fall back gracefully to local Web Speech TTS in renderer
    }
  }

  return {
    ...parsed,
    ttsAudioBase64,
    ttsMimeType,
    providerUsed: 'openai',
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
  const transcript =
    queryText.trim() ||
    'Compare clean energy generation costs and open a chart with key trade-offs';
  const q = transcript.toLowerCase();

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
      subtitle: 'Data Center Revenue ($B) & Gross Margin (%) Comparison',
      unit: '',
      kpis: [
        { label: 'Data Center Leader', value: 'NVIDIA', delta: '+112% YoY', trend: 'up' },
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
        'Data center compute spending has shifted structurally toward rack-scale accelerated clusters. While NVIDIA dominates training workloads, AMD MI325/MI350 and hyperscaler custom ASICs are capturing inference cost-efficiency share.',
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
          note: 'Avoids serialization overhead on high-frequency 16kHz audio frames.',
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

  // Case E: Clean Energy / Economics / General Multi-Window Showcase (Default rich demo)
  const isEnergy = /\b(solar|wind|nuclear|energy|power|electricity|climate|cost|lcoe)\b/.test(q);
  if (isEnergy || q.includes('compare')) {
    const chartPayload: ChartPayload = {
      kind: 'chart',
      chartType: 'bar',
      subtitle: 'Levelized Cost of Electricity ($/MWh) vs. Grid Capacity Factor (%)',
      unit: '$/MWh',
      kpis: [
        { label: 'Lowest Marginal LCOE', value: '$36/MWh', delta: 'Utility Solar', trend: 'down' },
        { label: 'Highest Reliability', value: '92.5%', delta: 'Nuclear Baseload', trend: 'up' },
        { label: 'Firming Storage Adder', value: '+$28/MWh', delta: '4-hr LiFePO4', trend: 'neutral' },
      ],
      series: [
        { key: 'lcoe', name: 'Unsubsidized LCOE ($/MWh)' },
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
        'Utility solar and onshore wind lead on raw MWh cost, while nuclear and firm dispatchable sources command higher LCOE in exchange for >90% 24/7 capacity factors.',
    };

    const researchPayload: ResearchPayload = {
      kind: 'research',
      category: 'Energy Economics Brief',
      executiveSummary:
        'Evaluating generation sources strictly on unsubsidized LCOE hides grid integration and firming expenses. Optimal modern grid portfolios pair low-cost variable renewables with 4–8 hour battery storage and clean firm baseload.',
      metrics: [
        { label: 'Solar 10-Yr Cost Drop', value: '-68%' },
        { label: 'Battery Pack Benchmark', value: '$98/kWh' },
        { label: '24/7 Data Center Demand', value: '+15% YoY' },
      ],
      sections: [
        {
          heading: 'Dispatchability vs. Marginal Cost',
          body: 'Variable renewables minimize daytime wholesale prices, whereas nuclear and geothermal anchor winter peak and overnight reliability.',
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
  config: AssistantConfig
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
    if (targetProvider === 'gemini') {
      return await callGeminiOrchestrator(req, openWindows, config);
    }
    if (targetProvider === 'openai') {
      return await callOpenAIOrchestrator(req, openWindows, config);
    }
    return runDemoInsightEngine(req.text || '', openWindows);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Return graceful fallback window with error diagnostic so user isn't left stranded
    const fallback = runDemoInsightEngine(req.text || 'Voice query', openWindows);
    return {
      ...fallback,
      spokenReply: `Cloud AI returned an error, so I switched to offline demo mode. Check your API key in Settings.`,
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
