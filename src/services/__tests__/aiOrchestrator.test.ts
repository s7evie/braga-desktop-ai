import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AssistantConfig,
  ChartPayload,
  InsightWindowRecord,
  NotesPayload,
} from '../../types/assistant';
import {
  describeToolAction,
  matchConfirmationIntent,
  matchWakeWord,
  normalizePayload,
  processAssistantQuery,
  resolveWebWindowReuse,
  shouldCaptureScreenForQuery,
} from '../aiOrchestrator';

const BASE_CONFIG: AssistantConfig = {
  provider: 'demo',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  lmStudioBaseUrl: 'http://localhost:1234/v1',
  lmStudioModel: '',
  voiceOutputEnabled: true,
  voiceProfile: 'scottish-local',
  handsFreeVad: true,
  confirmBeforeEnact: true,
  webSearchEnabled: true,
  wakeWordEnabled: false,
  alwaysListeningMode: false,
  speechRate: 1.0,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
};

function makeWindow(
  overrides: Partial<InsightWindowRecord> & Pick<InsightWindowRecord, 'id' | 'type' | 'payload'>
): InsightWindowRecord {
  const now = Date.now();
  return {
    title: `Test ${overrides.type}`,
    createdAt: now,
    updatedAt: now,
    pinned: true,
    minimized: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('aiOrchestrator — local window management commands', () => {
  it('handles tile, cascade, minimize all, and close all without hitting cloud APIs', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const openWin = makeWindow({
      id: 'win-1',
      type: 'chart',
      title: 'Energy Chart',
      payload: normalizePayload('chart'),
    });

    const cloudConfig: AssistantConfig = {
      ...BASE_CONFIG,
      provider: 'gemini',
      geminiApiKey: 'AIza-test-key',
    };

    const tile = await processAssistantQuery({ text: 'organise all windows' }, [openWin], cloudConfig);
    expect(tile.actions).toEqual([{ action: 'arrange_windows', arrangeMode: 'tile' }]);
    expect(tile.spokenReply).toContain('1 insight');

    const cascade = await processAssistantQuery({ text: 'cascade windows' }, [openWin], cloudConfig);
    expect(cascade.actions).toEqual([{ action: 'arrange_windows', arrangeMode: 'cascade' }]);

    const minAll = await processAssistantQuery({ text: 'minimise all windows' }, [openWin], cloudConfig);
    expect(minAll.actions).toEqual([{ action: 'arrange_windows', arrangeMode: 'minimizeAll' }]);
    expect(minAll.spokenReply).toContain('Minimised');

    const closeAll = await processAssistantQuery({ text: 'close all windows' }, [openWin], cloudConfig);
    expect(closeAll.actions).toEqual([{ action: 'arrange_windows', arrangeMode: 'closeAll' }]);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('closes the most recent window of a specific type', async () => {
    const w1 = makeWindow({ id: 'win-c1', type: 'chart', title: 'Old Chart', payload: normalizePayload('chart') });
    const w2 = makeWindow({ id: 'win-c2', type: 'chart', title: 'New Chart', payload: normalizePayload('chart') });

    const res = await processAssistantQuery({ text: 'close the chart window' }, [w1, w2], BASE_CONFIG);
    expect(res.actions).toEqual([{ action: 'close_window', windowId: 'win-c2' }]);
    expect(res.spokenReply).toContain('New Chart');
  });

  it('handles direct voice resize and maximise commands for open windows', async () => {
    const webWin = makeWindow({
      id: 'win-web-1',
      type: 'web',
      title: 'Images — Claudio Braga',
      payload: normalizePayload('web'),
    });

    const grow = await processAssistantQuery(
      { text: 'can you increase the web window by 100%?' },
      [webWin],
      BASE_CONFIG
    );
    expect(grow.actions).toEqual([
      {
        action: 'resize_window',
        windowId: 'win-web-1',
        title: 'Images — Claudio Braga',
        resize: { scale: 2 },
      },
    ]);

    const max = await processAssistantQuery(
      { text: 'maximise the web window' },
      [webWin],
      BASE_CONFIG
    );
    expect(max.actions[0].resize).toEqual({ preset: 'maximize' });
  });

  it('handles snap zones, pinning, PiP, multi-monitor moves, nudges, and multi-window layouts', async () => {
    const webWin = makeWindow({
      id: 'win-web-1',
      type: 'web',
      title: 'Tyne Castle — Images',
      payload: normalizePayload('web'),
    });
    const camWin = makeWindow({
      id: 'win-cam-1',
      type: 'webcam',
      title: 'Live Webcam',
      payload: normalizePayload('webcam'),
    });

    const leftHalfPin = await processAssistantQuery(
      { text: 'can you pin this window to the left-hand half of the monitor?' },
      [webWin],
      BASE_CONFIG
    );
    expect(leftHalfPin.actions).toEqual([
      {
        action: 'position_window',
        windowId: 'win-web-1',
        title: 'Tyne Castle — Images',
        position: { zone: 'left-half', pinned: true },
      },
    ]);

    const pip = await processAssistantQuery(
      { text: 'put the webcam in picture in picture bottom right' },
      [webWin, camWin],
      BASE_CONFIG
    );
    expect(pip.actions[0].windowId).toBe('win-cam-1');
    expect(pip.actions[0].position).toEqual({ zone: 'pip-bottom-right' });

    const twoThirds = await processAssistantQuery(
      { text: 'snap the web window to the right two thirds' },
      [webWin, camWin],
      BASE_CONFIG
    );
    expect(twoThirds.actions[0].position).toEqual({ zone: 'right-two-thirds' });

    const secondMon = await processAssistantQuery(
      { text: 'move this window to monitor 2' },
      [webWin],
      BASE_CONFIG
    );
    expect(secondMon.actions[0].position).toEqual({ display: 2 });

    const swap = await processAssistantQuery(
      { text: 'swap the two windows' },
      [webWin, camWin],
      BASE_CONFIG
    );
    expect(swap.actions).toEqual([{ action: 'arrange_windows', arrangeMode: 'swap' }]);

    const sideBySide = await processAssistantQuery(
      { text: 'put the windows side by side' },
      [webWin, camWin],
      BASE_CONFIG
    );
    expect(sideBySide.actions).toEqual([
      { action: 'arrange_windows', arrangeMode: 'sideBySide' },
    ]);
  });
});

describe('aiOrchestrator — offline demo insight engine', () => {
  it('spawns chart and research windows for clean energy cost comparison', async () => {
    const res = await processAssistantQuery(
      { text: 'Compare solar, wind, gas, and nuclear generation costs' },
      [],
      BASE_CONFIG
    );

    expect(res.providerUsed).toBe('demo');
    expect(res.actions).toHaveLength(2);
    expect(res.actions.map((a) => a.windowType)).toEqual(['chart', 'research']);
    const chartPayload = res.actions[0].payload as ChartPayload;
    expect(chartPayload.kind).toBe('chart');
    expect(chartPayload.data.length).toBeGreaterThanOrEqual(4);
  });

  it('updates an open chart window in place when asked to add hydroelectric and avoids duplicates', async () => {
    const initial = await processAssistantQuery(
      { text: 'Compare solar and nuclear energy costs' },
      [],
      BASE_CONFIG
    );
    const chartAction = initial.actions[0];
    const openChart = makeWindow({
      id: 'win-chart-1',
      type: 'chart',
      title: chartAction.title || 'Energy',
      payload: chartAction.payload!,
    });

    const updated = await processAssistantQuery(
      { text: 'Add hydroelectric to that chart' },
      [openChart],
      BASE_CONFIG
    );

    expect(updated.actions).toHaveLength(1);
    expect(updated.actions[0].action).toBe('update_window');
    expect(updated.actions[0].windowId).toBe('win-chart-1');
    const updatedPayload = updated.actions[0].payload as ChartPayload;
    expect(updatedPayload.data.some((d) => d.label === 'Hydroelectric')).toBe(true);

    // Repeating the same add request should not duplicate the row
    const duplicateAttempt = await processAssistantQuery(
      { text: 'Add hydroelectric to that chart' },
      [{ ...openChart, payload: updatedPayload }],
      BASE_CONFIG
    );
    const dupPayload = duplicateAttempt.actions[0].payload as ChartPayload;
    expect(dupPayload.data.filter((d) => d.label === 'Hydroelectric')).toHaveLength(1);
  });

  it('spawns semiconductor comparison chart + research brief for NVIDIA/AMD queries', async () => {
    const res = await processAssistantQuery(
      { text: 'Compare NVIDIA, AMD, and Intel data center margins' },
      [],
      BASE_CONFIG
    );
    expect(res.actions).toHaveLength(2);
    expect(res.actions[0].windowType).toBe('chart');
    expect(res.actions[1].windowType).toBe('research');
  });

  it('spawns code and architecture brief for TypeScript and Python code requests', async () => {
    const tsRes = await processAssistantQuery(
      { text: 'Show me a TypeScript realtime voice WebSocket controller' },
      [],
      BASE_CONFIG
    );
    expect(tsRes.actions[0].windowType).toBe('code');
    expect(tsRes.actions[0].payload?.kind).toBe('code');
    if (tsRes.actions[0].payload?.kind === 'code') {
      expect(tsRes.actions[0].payload.language).toBe('typescript');
    }

    const pyRes = await processAssistantQuery(
      { text: 'Write a Python async audio pipeline function' },
      [],
      BASE_CONFIG
    );
    expect(pyRes.actions[0].windowType).toBe('code');
    if (pyRes.actions[0].payload?.kind === 'code') {
      expect(pyRes.actions[0].payload.language).toBe('python');
    }
  });

  it('spawns a notes window and appends items in place on subsequent notes requests', async () => {
    const first = await processAssistantQuery(
      { text: 'Open a notes window with a checklist for my week' },
      [],
      BASE_CONFIG
    );
    expect(first.actions).toHaveLength(1);
    expect(first.actions[0].action).toBe('spawn_window');
    expect(first.actions[0].windowType).toBe('notes');
    const firstPayload = first.actions[0].payload as NotesPayload;
    const initialCount = firstPayload.items.length;

    const openNotes = makeWindow({
      id: 'win-notes-1',
      type: 'notes',
      title: first.actions[0].title || 'Notes',
      payload: firstPayload,
    });

    const second = await processAssistantQuery(
      { text: 'Add a task to finalize UAT sign-off' },
      [openNotes],
      BASE_CONFIG
    );
    expect(second.actions[0].action).toBe('update_window');
    expect(second.actions[0].windowId).toBe('win-notes-1');
    const secondPayload = second.actions[0].payload as NotesPayload;
    expect(secondPayload.items).toHaveLength(initialCount + 1);
    expect(secondPayload.items.at(-1)?.text).toContain('finalize UAT sign-off');
  });

  it('returns tailored research + notes fallback for general and non-energy compare prompts without spawning LCOE', async () => {
    const res = await processAssistantQuery(
      { text: 'Compare Edinburgh and Glasgow rail connections' },
      [],
      BASE_CONFIG
    );
    expect(res.providerUsed).toBe('demo');
    expect(res.actions.map((a) => a.windowType)).toEqual(['research', 'notes']);
    expect(res.spokenReply).not.toContain('energy');
  });

  it('does not spawn a bogus LCOE chart when voice audio has no transcript in offline demo mode', async () => {
    const res = await processAssistantQuery(
      { audioBase64: 'UklGRg==', audioMimeType: 'audio/webm' },
      [],
      BASE_CONFIG
    );
    expect(res.providerUsed).toBe('demo');
    expect(res.actions).toEqual([]);
    expect(res.spokenReply).toContain('Google Gemini or OpenAI API key');
  });
});

describe('aiOrchestrator — cloud provider routing, Gemini, and OpenAI', () => {
  it('falls back to demo when provider is gemini or openai without an API key', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { text: 'Compare solar and wind costs' },
      [],
      { ...BASE_CONFIG, provider: 'gemini', geminiApiKey: '' }
    );
    expect(res.providerUsed).toBe('demo');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('calls Gemini with multimodal audio inlineData and parses fenced JSON responses', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '```json\n{"transcript":"Check server health","spokenReply":"All systems nominal.","actions":[{"action":"spawn_window","windowType":"notes","title":"Health Check","payload":{"kind":"notes","markdownBody":"OK","items":[]}}]}\n```',
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { audioBase64: 'UklGRg==', audioMimeType: 'audio/wav;codecs=pcm' },
      [],
      { ...BASE_CONFIG, provider: 'gemini', geminiApiKey: 'AIza-secret' }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('gemini-3.5-flash-lite:generateContent');
    const body = JSON.parse(String(init.body));
    expect(body.contents[0].parts[0].inlineData).toEqual({
      mimeType: 'audio/wav',
      data: 'UklGRg==',
    });

    expect(res.providerUsed).toBe('gemini');
    expect(res.transcript).toBe('Check server health');
    expect(res.spokenReply).toBe('All systems nominal.');
    expect(res.actions).toHaveLength(1);
  });

  it('calls Gemini Cloud Scottish TTS and wraps PCM16 audio into a valid WAV when voiceProfile is scottish-cloud', async () => {
    const fakePcm = new Uint8Array([0, 0, 1, 0, 2, 0, 3, 0]);
    const fakePcmBase64 = globalThis.btoa(String.fromCharCode(...fakePcm));
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      transcript: 'Status check',
                      spokenReply: 'All systems nominal.',
                      actions: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/L16;codec=pcm;rate=24000',
                      data: fakePcmBase64,
                    },
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { text: 'Status check' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'gemini',
        geminiApiKey: 'AIza-secret',
        voiceProfile: 'scottish-cloud',
      }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toContain('gemini-2.5-flash-preview-tts:generateContent');
    expect(res.ttsMimeType).toBe('audio/wav');
    expect(res.ttsAudioBase64).toBeTruthy();
    // Verify RIFF WAV header
    const decoded = globalThis.atob(res.ttsAudioBase64!);
    expect(decoded.slice(0, 4)).toBe('RIFF');
    expect(decoded.slice(8, 12)).toBe('WAVE');
  });

  it('calls OpenAI Whisper, Chat, and Cloud Scottish Neural TTS (gpt-4o-mini-tts) when voiceProfile is scottish-cloud', async () => {
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03]);
    const fetchSpy = vi
      .fn()
      // 1. Whisper STT
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ text: 'Summarise quarterly growth' }),
      })
      // 2. Chat completion
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  transcript: 'Summarise quarterly growth',
                  spokenReply: 'Opened your quarterly growth brief.',
                  actions: [
                    {
                      action: 'spawn_window',
                      windowType: 'research',
                      title: 'Q4 Growth',
                      payload: {
                        kind: 'research',
                        executiveSummary: 'Strong quarter.',
                        sections: [],
                      },
                    },
                  ],
                }),
              },
            },
          ],
        }),
      })
      // 3. TTS
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => mp3Bytes.buffer,
      });

    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { audioBase64: 'UklGRg==', audioMimeType: 'audio/webm' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'openai',
        openaiApiKey: 'sk-test',
        voiceOutputEnabled: true,
        voiceProfile: 'scottish-cloud',
      }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[0][0]).toContain('/audio/transcriptions');
    expect(fetchSpy.mock.calls[1][0]).toContain('/chat/completions');
    expect(fetchSpy.mock.calls[2][0]).toContain('/audio/speech');

    const ttsBody = JSON.parse(String((fetchSpy.mock.calls[2][1] as RequestInit).body));
    expect(ttsBody.model).toBe('gpt-4o-mini-tts');
    expect(ttsBody.voice).toBe('coral');
    expect(ttsBody.instructions).toContain('Scottish accent');

    expect(res.providerUsed).toBe('openai');
    expect(res.transcript).toBe('Summarise quarterly growth');
    expect(res.ttsMimeType).toBe('audio/mpeg');
    expect(res.ttsAudioBase64).toBeTruthy();
  });

  it('skips OpenAI TTS call when voiceOutputEnabled is false', async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                transcript: 'Silent query',
                spokenReply: 'Done.',
                actions: [],
              }),
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { text: 'Silent query' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'openai',
        openaiApiKey: 'sk-test',
        voiceOutputEnabled: false,
      }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res.ttsAudioBase64).toBeUndefined();
  });

  it('extracts readable JSON error messages on cloud HTTP failure without spawning fake demo windows', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () =>
          JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }),
      })
    );

    const res = await processAssistantQuery(
      { text: 'Compare solar and wind costs' },
      [],
      { ...BASE_CONFIG, provider: 'gemini', geminiApiKey: 'bad-key' }
    );

    expect(res.providerUsed).toBe('gemini');
    expect(res.error).toBe('Gemini API error (401): API key not valid. Please pass a valid API key.');
    expect(res.spokenReply).toContain('diagnostic banner');
    expect(res.actions).toEqual([]);
  });
});

describe('normalizePayload', () => {
  it('handles webcam, telemetry, timer, web, and safe desktop system commands in demo mode', async () => {
    const cam = await processAssistantQuery({ text: 'Open a live webcam view' }, [], BASE_CONFIG);
    expect(cam.actions[0].windowType).toBe('webcam');

    const tel = await processAssistantQuery({ text: 'Show live PC telemetry' }, [], BASE_CONFIG);
    expect(tel.actions[0].windowType).toBe('telemetry');

    const tmr = await processAssistantQuery({ text: 'Set a 10 minute timer for pasta' }, [], BASE_CONFIG);
    expect(tmr.actions[0].windowType).toBe('timer');
    expect(tmr.actions[0].payload?.kind).toBe('timer');
    if (tmr.actions[0].payload?.kind === 'timer') {
      expect(tmr.actions[0].payload.timers[0].durationSec).toBe(600);
    }

    const web = await processAssistantQuery({ text: 'Open BBC Sport website' }, [], BASE_CONFIG);
    expect(web.actions[0].windowType).toBe('web');

    const app = await processAssistantQuery({ text: 'Launch Chrome' }, [], BASE_CONFIG);
    expect(app.actions[0].action).toBe('system_command');
    expect(app.actions[0].systemCommand?.target).toBe('chrome');
  });

  it('sends Google Search grounding, conversation memory, and vision images to Gemini and handles wake-word ignore', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    transcript: 'What is on my screen?',
                    spokenReply: 'I can see a TypeScript test failure, Stevie.',
                    actions: [],
                  }),
                },
              ],
            },
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: 'https://www.bbc.co.uk/weather', title: 'BBC Weather' } },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      {
        text: 'What is on my screen?',
        imageBase64: 'ZmFrZS1qcGVn',
        imageMimeType: 'image/jpeg',
      },
      [],
      {
        ...BASE_CONFIG,
        provider: 'gemini',
        geminiApiKey: 'AQ.AbTestKey',
        webSearchEnabled: true,
      },
      [
        { id: 't1', role: 'user', text: 'Hello Braga', timestamp: 1 },
        { id: 't2', role: 'assistant', text: 'Hello Stevie.', timestamp: 2 },
      ]
    );

    const body = JSON.parse(String((fetchSpy.mock.calls[0][1] as RequestInit).body));
    expect(body.tools).toEqual([{ google_search: {} }]);
    expect(body.contents).toHaveLength(3); // 2 history turns + current user turn
    expect(body.contents[2].parts[0].inlineData).toEqual({
      mimeType: 'image/jpeg',
      data: 'ZmFrZS1qcGVn',
    });
    expect(res.groundingSources).toEqual([
      { title: 'BBC Weather', uri: 'https://www.bbc.co.uk/weather' },
    ]);

    // Helper checks
    expect(matchConfirmationIntent('aye go ahead')).toBe('confirm');
    expect(matchConfirmationIntent('cancel that')).toBe('cancel');
    expect(shouldCaptureScreenForQuery('Look at my screen please')).toBe(true);
    expect(
      describeToolAction({
        action: 'spawn_window',
        windowType: 'webcam',
        title: 'Live Camera',
      })
    ).toBe('Open Live Webcam: Live Camera');
  });

  it('automatically retries without google_search when free-tier grounding returns 429 quota error', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: async () => JSON.stringify({ error: { message: 'Exceeded search grounding quota' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      transcript: 'Hello Braga',
                      spokenReply: 'Hello Stevie, ready when you are.',
                      actions: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { text: 'Hello Braga' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'gemini',
        geminiApiKey: 'AQ.AbTestKey',
        webSearchEnabled: true,
      }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String((fetchSpy.mock.calls[1][1] as RequestInit).body));
    expect(secondBody.tools).toBeUndefined();
    expect(res.spokenReply).toContain('Hello Stevie');
    expect(res.error).toBeUndefined();
  });

  it('auto-detects non-embedding LM Studio model, strips <think> tags, and parses JSON cleanly', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: [
            { id: 'text-embedding-nomic-embed-text-v1.5' },
            { id: 'qwen/qwen4-35b-a3b' },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content:
                  '<think>Stevie wants a webcam window.</think>{"transcript":"Open my webcam","spokenReply":"Opening your webcam now, Stevie.","actions":[{"action":"spawn_window","windowType":"webcam","title":"Live Webcam"}]}',
              },
            },
          ],
        }),
      });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { text: 'Open my webcam please' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'lmstudio',
        lmStudioBaseUrl: 'http://localhost:1234/v1',
        lmStudioModel: '',
      }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0][0]).toBe('http://localhost:1234/v1/models');
    const chatBody = JSON.parse(String((fetchSpy.mock.calls[1][1] as RequestInit).body));
    expect(chatBody.model).toBe('qwen/qwen4-35b-a3b');
    expect(res.providerUsed).toBe('lmstudio');
    expect(res.spokenReply).toBe('Opening your webcam now, Stevie.');
    expect(res.actions).toHaveLength(1);
    expect(res.actions[0].windowType).toBe('webcam');
  });

  it('handles plain-text replies from local LM Studio models gracefully without JSON crash', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content:
                  '<think>Simple question.</think>The capital of Scotland is Edinburgh, Stevie.',
              },
            },
          ],
        }),
      })
    );

    const res = await processAssistantQuery(
      { text: 'What is the capital of Scotland?' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'lmstudio',
        lmStudioBaseUrl: 'http://localhost:1234/v1',
        lmStudioModel: 'qwen3.8-27b',
      }
    );

    expect(res.providerUsed).toBe('lmstudio');
    expect(res.spokenReply).toBe('The capital of Scotland is Edinburgh, Stevie.');
    expect(res.actions).toEqual([]);
    expect(res.error).toBeUndefined();
  });

  it('matches the BRAGA keyword (including Scottish/Whisper phonetic variants) and extracts clean commands', () => {
    expect(matchWakeWord('Braga, open my webcam')).toEqual({
      matched: true,
      command: 'open my webcam',
    });
    expect(matchWakeWord('Hey Braga, set a 5 minute timer')).toEqual({
      matched: true,
      command: 'set a 5 minute timer',
    });
    expect(matchWakeWord('Braga')).toEqual({
      matched: true,
      command: '',
    });
    expect(matchWakeWord('Hey Broker, open live telemetry')).toEqual({
      matched: true,
      command: 'open live telemetry',
    });
    expect(matchWakeWord('Braga, show me images of Claudio Braga')).toEqual({
      matched: true,
      command: 'show me images of Claudio Braga',
    });
    expect(matchWakeWord('Can you find me images of Claudio Braga?')).toEqual({
      matched: false,
      command: '',
    });
    expect(matchWakeWord('Open my webcam, Braga.')).toEqual({
      matched: true,
      command: 'Open my webcam',
    });
    expect(matchWakeWord('Just chatting about football in the background')).toEqual({
      matched: false,
      command: '',
    });
  });

  it('reuses an existing open web window unless Stevie explicitly asks for a new window', () => {
    const existingWeb = makeWindow({
      id: 'win-web-bbc',
      type: 'web',
      title: 'BBC Market Data',
      payload: { kind: 'web', url: 'https://www.bbc.co.uk/news/business/market-data' },
    });

    const spawnSport = [
      {
        action: 'spawn_window' as const,
        windowType: 'web' as const,
        title: 'BBC Sport',
        payload: { kind: 'web' as const, url: 'https://www.bbc.co.uk/sport' },
      },
    ];

    const reused = resolveWebWindowReuse(spawnSport, [existingWeb], 'open the sports page');
    expect(reused[0].action).toBe('update_window');
    expect(reused[0].windowId).toBe('win-web-bbc');

    const separate = resolveWebWindowReuse(
      spawnSport,
      [existingWeb],
      'open BBC Sport in a new window'
    );
    expect(separate[0].action).toBe('spawn_window');
    expect(separate[0].windowId).toBeUndefined();
  });

  it('returns matching payload as-is and synthesizes valid defaults when missing or mismatched', () => {
    const chart = normalizePayload('chart');
    expect(chart.kind).toBe('chart');

    const code = normalizePayload('code');
    expect(code.kind).toBe('code');

    const notes = normalizePayload('notes');
    expect(notes.kind).toBe('notes');

    const research = normalizePayload('research');
    expect(research.kind).toBe('research');

    // Mismatched kind falls back to requested windowType
    const mismatched = normalizePayload('code', notes);
    expect(mismatched.kind).toBe('code');

    // Matching kind is preserved
    const preserved = normalizePayload('notes', {
      kind: 'notes',
      markdownBody: 'Preserved',
      items: [],
    });
    expect(preserved.kind === 'notes' && preserved.markdownBody).toBe('Preserved');
  });

  it('normalises nested local-LLM action objects and empty payloads from LM Studio', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                transcript: 'open my telemetry dashboard',
                spokenReply: 'Opening the telemetry window, Stevie.',
                actions: [
                  {
                    spawn_window: {
                      windowType: 'telemetry',
                      title: 'PC Telemetry',
                      payload: {},
                    },
                  },
                ],
              }),
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const res = await processAssistantQuery(
      { text: 'please pull up a hardware monitor dashboard' },
      [],
      {
        ...BASE_CONFIG,
        provider: 'lmstudio',
        lmStudioModel: 'mistral-small-3.1-24b-instruct-2503',
      }
    );

    expect(res.providerUsed).toBe('lmstudio');
    expect(res.actions).toHaveLength(1);
    expect(res.actions[0].action).toBe('spawn_window');
    expect(res.actions[0].windowType).toBe('telemetry');
    expect(res.actions[0].payload?.kind).toBe('telemetry');
  });

  it('matches natural telemetry and webcam voice phrasings with trailing punctuation instantly', async () => {
    const telemetry = await processAssistantQuery(
      { text: 'show me via PC telemetry.' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(telemetry.actions).toHaveLength(1);
    expect(telemetry.actions[0].windowType).toBe('telemetry');

    const webcam = await processAssistantQuery(
      { text: 'can you open my webcam?' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(webcam.actions).toHaveLength(1);
    expect(webcam.actions[0].windowType).toBe('webcam');
  });

  it('selects a single photo and maximises the open image search window on full-screen follow-up', async () => {
    const existingWeb = makeWindow({
      id: 'win-img-1',
      type: 'web',
      title: 'Edinburgh Castle — Images',
      payload: {
        kind: 'web',
        url: 'https://duckduckgo.com/?q=Edinburgh+Castle&iax=images&ia=images',
      },
    });

    const res = await processAssistantQuery(
      { text: 'Okay, I can still see multiple images, just select one and make it full screen.' },
      [existingWeb],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );

    expect(res.actions).toHaveLength(2);
    expect(res.actions[0].action).toBe('update_window');
    expect(res.actions[0].windowId).toBe('win-img-1');
    expect(
      res.actions[0].payload?.kind === 'web' &&
        res.actions[0].payload.singleImageQuery
    ).toBe('Edinburgh Castle');
    expect(res.actions[1]).toMatchObject({
      action: 'resize_window',
      windowId: 'win-img-1',
      resize: { preset: 'maximize' },
    });
  });

  it('routes close calculator directly to safe close_app and strips unsolicited spawn_window on Vision Q&A', async () => {
    const closeRes = await processAssistantQuery(
      { text: 'Close the calculator app.' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(closeRes.actions).toEqual([
      {
        action: 'system_command',
        systemCommand: { command: 'close_app', target: 'calculator', label: 'calculator' },
      },
    ]);

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                transcript: 'Look at this live webcam snapshot and briefly tell me what you see.',
                spokenReply: 'I see Stevie at his desk.',
                actions: [
                  {
                    action: 'spawn_window',
                    windowType: 'web',
                    title: 'Webcam Snapshot',
                    payload: { kind: 'web', url: 'https://duckduckgo.com/?q=man+at+desk', singleImageQuery: 'man at desk' },
                  },
                ],
              }),
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const visionRes = await processAssistantQuery(
      {
        text: 'Look at this live webcam snapshot and briefly tell me what you see.',
        imageBase64: 'AAAA',
        imageMimeType: 'image/jpeg',
      },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(visionRes.spokenReply).toBe('I see Stevie at his desk.');
    expect(visionRes.actions).toEqual([]);
  });

  it('opens the main story, topic-matched article, and navigates back using visible web pageLinks', async () => {
    const bbcBusiness = makeWindow({
      id: 'win-bbc-biz',
      type: 'web',
      title: 'BBC Business News',
      payload: {
        kind: 'web',
        url: 'https://www.bbc.co.uk/news/business',
        pageTitle: 'Business - BBC News',
        pageLinks: [
          {
            text: 'Bank of England holds UK interest rates steady at 4.5%',
            url: 'https://www.bbc.co.uk/news/articles/c1111111111o',
          },
          {
            text: 'Energy bills forecast to drop next quarter across Scotland',
            url: 'https://www.bbc.co.uk/news/articles/c2222222222o',
          },
        ],
      },
    });

    const leadRes = await processAssistantQuery(
      { text: 'Open the main story on that page.' },
      [bbcBusiness],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(leadRes.actions).toHaveLength(1);
    expect(leadRes.actions[0].action).toBe('update_window');
    expect(leadRes.actions[0].windowId).toBe('win-bbc-biz');
    expect(
      leadRes.actions[0].payload?.kind === 'web' && leadRes.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/news/articles/c1111111111o');

    const topicRes = await processAssistantQuery(
      { text: 'Open the story about energy bills.' },
      [bbcBusiness],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(
      topicRes.actions[0].payload?.kind === 'web' && topicRes.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/news/articles/c2222222222o');

    const openedArticle = makeWindow({
      id: 'win-bbc-biz',
      type: 'web',
      title: 'Bank of England holds UK interest rates steady',
      payload: {
        kind: 'web',
        url: 'https://www.bbc.co.uk/news/articles/c1111111111o',
        previousUrl: 'https://www.bbc.co.uk/news/business',
      },
    });
    const backRes = await processAssistantQuery(
      { text: 'Go back.' },
      [openedArticle],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(
      backRes.actions[0].payload?.kind === 'web' && backRes.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/news/business');

    const scrollRes = await processAssistantQuery(
      { text: 'Scroll down.' },
      [bbcBusiness],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(scrollRes.actions[0].action).toBe('update_window');
    expect(
      scrollRes.actions[0].payload?.kind === 'web' &&
        scrollRes.actions[0].payload.scrollAction?.direction
    ).toBe('down');
    expect(
      scrollRes.actions[0].payload?.kind === 'web' &&
        scrollRes.actions[0].payload.pageLinks?.length
    ).toBe(2);
  });

  it('routes external app focus, maximise, and system media controls via 0ms fast-paths', async () => {
    const focusRes = await processAssistantQuery(
      { text: 'Bring Spotify to the front.' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(focusRes.actions).toEqual([
      {
        action: 'system_command',
        systemCommand: { command: 'focus_app', target: 'spotify', label: 'spotify' },
      },
    ]);

    const maxRes = await processAssistantQuery(
      { text: 'Make Spotify full screen.' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(maxRes.actions).toEqual([
      {
        action: 'system_command',
        systemCommand: { command: 'maximize_app', target: 'spotify', label: 'spotify' },
      },
    ]);

    const playRes = await processAssistantQuery(
      { text: 'Can you press the play button?' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(playRes.actions).toEqual([
      {
        action: 'system_command',
        systemCommand: { command: 'media_control', target: 'play_pause', label: 'Play / Pause' },
      },
    ]);

    const nextRes = await processAssistantQuery(
      { text: 'Next track.' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(nextRes.actions[0].systemCommand?.target).toBe('next_track');
  });

  it('repairs truncated Chart.js JSON, coerces code.content, strips unsolicited DuckDuckGo & non-allowlisted apps, and handles hyphenated PiP + full-screen single-photo spawn', async () => {
    // BL-03: hyphenated bottom-right picture-in-picture
    const telWin = makeWindow({
      id: 'win-tel-1',
      type: 'telemetry',
      title: 'Live PC Telemetry',
      payload: { kind: 'telemetry', focus: 'overview' },
    });
    const pipRes = await processAssistantQuery(
      { text: 'Put the telemetry window in bottom-right picture-in-picture.' },
      [telWin],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(pipRes.actions[0]).toMatchObject({
      action: 'position_window',
      windowId: 'win-tel-1',
      position: { zone: 'pip-bottom-right' },
    });

    // BL-04: brand-new single photo full-screen attaches resize: { preset: 'maximize' }
    const photoRes = await processAssistantQuery(
      { text: 'Show me a single photo of Tynecastle Stadium full screen.' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(photoRes.actions[0].action).toBe('spawn_window');
    expect(photoRes.actions[0].resize).toEqual({ preset: 'maximize' });

    // BL-01 (truncated Chart.js JSON missing final '}')
    const truncatedChartJson =
      '{"transcript":"Chart","spokenReply":"Here is your broadband chart.","actions":[{"action":"spawn_window","windowType":"chart","title":"UK Broadband","payload":{"kind":"chart","type":"bar","data":{"labels":["BT","Sky","Virgin"],"datasets":[{"label":"Mbps","data":[67,59,518]}]}}}]';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ choices: [{ message: { content: truncatedChartJson } }] }),
      })
    );
    const chartRes = await processAssistantQuery(
      { text: 'Create a broadband bar chart' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(chartRes.spokenReply).toBe('Here is your broadband chart.');
    expect(chartRes.actions[0].payload?.kind).toBe('chart');
    if (chartRes.actions[0].payload?.kind === 'chart') {
      expect(chartRes.actions[0].payload.data).toHaveLength(3);
      expect(chartRes.actions[0].payload.data[2].value).toBe(518);
    }

    // BL-01 (code payload using "content" instead of "code")
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  transcript: 'Python script',
                  spokenReply: 'Opened your Python script.',
                  actions: [
                    {
                      action: 'spawn_window',
                      windowType: 'code',
                      title: 'CPU Monitor',
                      payload: { kind: 'code', content: 'import psutil\nprint(psutil.cpu_percent())' },
                    },
                  ],
                }),
              },
            },
          ],
        }),
      })
    );
    const codeRes = await processAssistantQuery(
      { text: 'Write a Python script' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(
      codeRes.actions[0].payload?.kind === 'code' && codeRes.actions[0].payload.code
    ).toContain('import psutil');

    // BL-02 + BL-05 (strips unsolicited DuckDuckGo on simple Q&A and drops non-allowlisted "banking" app)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  transcript: 'What is the capital of Scotland?',
                  spokenReply: 'The capital of Scotland is Edinburgh.',
                  actions: [
                    {
                      action: 'spawn_window',
                      windowType: 'web',
                      title: 'DuckDuckGo',
                      payload: { kind: 'web', url: 'https://duckduckgo.com/?q=capital+of+Scotland' },
                    },
                    {
                      action: 'system_command',
                      systemCommand: { command: 'launch_app', target: 'banking' },
                    },
                  ],
                }),
              },
            },
          ],
        }),
      })
    );
    const cleanQa = await processAssistantQuery(
      { text: 'What is the capital of Scotland?' },
      [],
      { ...BASE_CONFIG, provider: 'lmstudio', lmStudioModel: 'mistral-small-3.1-24b-instruct-2503' }
    );
    expect(cleanQa.actions).toEqual([]);
  });

  it('handles all P1 and P2 zero-latency fast-paths (web controls, article reader, settings, Spotify/YouTube, multi-timer, reminders, export, screenshot, lock, clipboard, file search)', async () => {
    const webWin = makeWindow({
      id: 'win-bbc-1',
      type: 'web',
      title: 'BBC Article',
      payload: {
        kind: 'web',
        url: 'https://www.bbc.co.uk/news/articles/c1000000001o',
        pageTextExcerpt:
          'Scottish renewable energy generation reached a record high this winter. Grid operators credited strong offshore wind output and new battery storage facilities across Fife.',
        zoomFactor: 1.0,
      },
    });

    // BL-09: Reload, Zoom In/Out/Reset, Manual Reject Cookies
    const reload = await processAssistantQuery({ text: 'Reload this webpage.' }, [webWin], BASE_CONFIG);
    expect(reload.actions[0].payload?.kind === 'web' && reload.actions[0].payload.reloadNonce).toBeTruthy();

    const zoomIn = await processAssistantQuery({ text: 'Zoom in on this webpage.' }, [webWin], BASE_CONFIG);
    expect(zoomIn.actions[0].payload?.kind === 'web' && zoomIn.actions[0].payload.zoomFactor).toBe(1.2);

    const cookies = await processAssistantQuery(
      { text: 'Can you reject additional cookies on this page?' },
      [webWin],
      BASE_CONFIG
    );
    expect(cookies.actions[0].payload?.kind === 'web' && cookies.actions[0].payload.cleanPopupsNonce).toBeTruthy();

    // BL-07: Read main article aloud
    const readAloud = await processAssistantQuery(
      { text: 'Read the main article on this page aloud to me.' },
      [webWin],
      BASE_CONFIG
    );
    expect(readAloud.actions).toEqual([]);
    expect(readAloud.spokenReply).toContain('Scottish renewable energy generation');

    // BL-10: Voice settings control
    const alwaysOn = await processAssistantQuery(
      { text: 'Switch to always listening mode.' },
      [],
      BASE_CONFIG
    );
    expect(alwaysOn.actions[0].systemCommand?.command).toBe('update_config');
    expect(alwaysOn.actions[0].systemCommand?.target).toContain('"alwaysListeningMode":true');

    const faster = await processAssistantQuery({ text: 'Speak faster.' }, [], BASE_CONFIG);
    expect(faster.actions[0].systemCommand?.target).toBe('speech_faster');

    // BL-11: Spotify search URI & YouTube search
    const spotify = await processAssistantQuery({ text: 'Play some Oasis on Spotify.' }, [], BASE_CONFIG);
    expect(spotify.actions[0].systemCommand?.command).toBe('spotify_search');
    expect(spotify.actions[0].systemCommand?.target).toBe('spotify:search:Oasis');

    const yt = await processAssistantQuery(
      { text: 'Play YouTube video of Hearts highlights.' },
      [],
      BASE_CONFIG
    );
    expect(yt.actions[0].payload?.kind === 'web' && yt.actions[0].payload.url).toBe(
      'https://www.youtube.com/results?search_query=Hearts%20highlights'
    );

    // BL-12: Multi-timer & Wall-clock reminder
    const multi = await processAssistantQuery(
      { text: 'Set a 5 minute timer for tea and a 20 minute timer for oven.' },
      [],
      BASE_CONFIG
    );
    expect(multi.actions[0].payload?.kind).toBe('timer');
    if (multi.actions[0].payload?.kind === 'timer') {
      expect(multi.actions[0].payload.timers).toHaveLength(2);
      expect(multi.actions[0].payload.timers[0].durationSec).toBe(300);
      expect(multi.actions[0].payload.timers[1].durationSec).toBe(1200);
    }

    const remind = await processAssistantQuery(
      { text: 'Remind me at 5pm to check the football scores.' },
      [],
      BASE_CONFIG
    );
    expect(remind.actions[0].payload?.kind).toBe('timer');
    if (remind.actions[0].payload?.kind === 'timer') {
      expect(remind.actions[0].payload.timers[0].label).toContain('17:00');
      expect(remind.actions[0].payload.timers[0].label).toContain('check the football scores');
    }

    // BL-13: Clipboard
    const clip = await processAssistantQuery(
      { text: 'Read what is on my clipboard and summarise it.' },
      [],
      BASE_CONFIG
    );
    expect(clip.actions[0].systemCommand?.command).toBe('read_clipboard');
    expect(clip.actions[0].systemCommand?.target).toBe('summarise');

    // BL-14: Save screenshot & export notes
    expect(shouldCaptureScreenForQuery('Take a screenshot and save it to my Pictures folder.')).toBe(false);
    const shot = await processAssistantQuery(
      { text: 'Take a screenshot and save it to my Pictures folder.' },
      [],
      BASE_CONFIG
    );
    expect(shot.actions[0].systemCommand?.command).toBe('save_screenshot');
    expect(shot.actions[0].systemCommand?.target).toBe('pictures');

    const exp = await processAssistantQuery(
      { text: 'Save my notes to a file on my Desktop.' },
      [],
      BASE_CONFIG
    );
    expect(exp.actions[0].systemCommand?.command).toBe('export_window');
    expect(exp.actions[0].systemCommand?.target).toBe('desktop');

    // BL-15: Lock PC
    const lock = await processAssistantQuery({ text: 'Lock my computer.' }, [], BASE_CONFIG);
    expect(lock.actions[0].systemCommand?.command).toBe('lock_pc');
    expect(lock.actions[0].systemCommand?.target).toBe('lock');

    // BL-16: Local file search
    const findPdf = await processAssistantQuery(
      { text: 'Find my latest PDF file in Downloads.' },
      [],
      BASE_CONFIG
    );
    expect(findPdf.actions[0].systemCommand?.command).toBe('find_files');
    expect(findPdf.actions[0].systemCommand?.target).toBe('downloads|.pdf|');

    // Visible page navLinks click-through (e.g. BBC News -> Scotland link instead of DuckDuckGo search)
    const bbcNewsWin = makeWindow({
      id: 'win-bbc-news',
      type: 'web',
      title: 'BBC News',
      payload: {
        kind: 'web',
        url: 'https://www.bbc.co.uk/news',
        pageLinks: [
          {
            text: 'Top headline story across the UK today',
            url: 'https://www.bbc.co.uk/news/articles/c1111111111o',
          },
        ],
        navLinks: [
          { text: 'UK', url: 'https://www.bbc.co.uk/news/uk' },
          { text: 'Scotland', url: 'https://www.bbc.co.uk/news/scotland' },
          { text: 'Politics', url: 'https://www.bbc.co.uk/news/politics' },
          { text: 'Business', url: 'https://www.bbc.co.uk/news/business' },
        ],
      },
    });

    const scot1 = await processAssistantQuery(
      { text: 'Okay, focus on Scotland.' },
      [bbcNewsWin],
      BASE_CONFIG
    );
    expect(scot1.actions[0].action).toBe('update_window');
    expect(scot1.actions[0].windowId).toBe('win-bbc-news');
    expect(
      scot1.actions[0].payload?.kind === 'web' && scot1.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/news/scotland');

    const scot2 = await processAssistantQuery(
      { text: 'No, I just said Scotland, page.' },
      [bbcNewsWin],
      BASE_CONFIG
    );
    expect(
      scot2.actions[0].payload?.kind === 'web' && scot2.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/news/scotland');

    const scot3 = await processAssistantQuery(
      { text: 'Well, you can just open the Scotland page.' },
      [bbcNewsWin],
      BASE_CONFIG
    );
    expect(
      scot3.actions[0].payload?.kind === 'web' && scot3.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/news/scotland');

    // Short title match on iPlayer ("Elvis"), stop-word filtering ("for" should not match unrelated headline), and meta-complaint guard
    const iplayerWin = makeWindow({
      id: 'win-iplayer',
      type: 'web',
      title: 'BBC iPlayer',
      payload: {
        kind: 'web',
        url: 'https://www.bbc.co.uk/iplayer/search?q=Elvis',
        pageLinks: [
          {
            text: '16:18 GMT 23 December Driving home for Christmas',
            url: 'https://www.bbc.co.uk/news/live/christmas',
          },
          {
            text: 'Elvis',
            url: 'https://www.bbc.co.uk/iplayer/episode/m002elvis/elvis',
          },
        ],
        navLinks: [
          { text: 'BBC Homepage', url: 'https://www.bbc.co.uk/' },
          { text: 'Films', url: 'https://www.bbc.co.uk/iplayer/browse/films' },
        ],
      },
    });

    const elvisClick = await processAssistantQuery(
      { text: "There is one there, it's just called Elvis." },
      [iplayerWin],
      BASE_CONFIG
    );
    expect(
      elvisClick.actions[0].payload?.kind === 'web' && elvisClick.actions[0].payload.url
    ).toBe('https://www.bbc.co.uk/iplayer/episode/m002elvis/elvis');

    // Meta-complaint should NOT click BBC Homepage
    const complaint = await processAssistantQuery(
      { text: 'So you open the BBC homepage rather than the Elvis film on BBC iPlayer.' },
      [iplayerWin],
      BASE_CONFIG
    );
    expect(
      complaint.actions.some(
        (a) => a.payload?.kind === 'web' && a.payload.url === 'https://www.bbc.co.uk/'
      )
    ).toBe(false);

    // Hybrid routing: BBC iPlayer & Netflix -> signed-in desktop browser; BBC News full screen -> HUD maximised
    const iplayerDirect = await processAssistantQuery(
      { text: 'Yes, can you open the eyepower?' },
      [],
      BASE_CONFIG
    );
    expect(iplayerDirect.actions[0].systemCommand?.command).toBe('open_url');
    expect(iplayerDirect.actions[0].systemCommand?.target).toBe('https://www.bbc.co.uk/iplayer');

    const bbcNewsFull = await processAssistantQuery(
      { text: 'Open BBC News full screen.' },
      [],
      BASE_CONFIG
    );
    expect(bbcNewsFull.actions[0].resize?.preset).toBe('maximize');

    const iplayerShow = await processAssistantQuery(
      { text: 'Watch Strike on BBC iPlayer.' },
      [],
      BASE_CONFIG
    );
    expect(iplayerShow.actions[0].systemCommand?.command).toBe('open_url');
    expect(iplayerShow.actions[0].systemCommand?.target).toBe(
      'https://www.bbc.co.uk/iplayer/search?q=Strike'
    );

    const iplayerAndFull = await processAssistantQuery(
      { text: 'Can you open BBC iPlayer and full screen?' },
      [],
      BASE_CONFIG
    );
    expect(iplayerAndFull.actions[0].systemCommand?.command).toBe('open_url');
    expect(iplayerAndFull.actions[1].systemCommand?.command).toBe('maximize_app');

    const playInPage1 = await processAssistantQuery(
      { text: 'OK, can you play it?' },
      [iplayerWin],
      BASE_CONFIG
    );
    expect(
      playInPage1.actions[0].payload?.kind === 'web' &&
        playInPage1.actions[0].payload.clickAction?.target
    ).toBe('play');

    const playInPage2 = await processAssistantQuery(
      { text: "There's a play button on the page, can you not press that?" },
      [iplayerWin],
      BASE_CONFIG
    );
    expect(
      playInPage2.actions[0].payload?.kind === 'web' &&
        playInPage2.actions[0].payload.clickAction?.target
    ).toBe('play');

    const openInChrome = await processAssistantQuery(
      { text: 'Play this in Chrome.' },
      [iplayerWin],
      BASE_CONFIG
    );
    expect(openInChrome.actions[0].systemCommand?.command).toBe('open_url');
    expect(openInChrome.actions[0].systemCommand?.target).toBe(
      'https://www.bbc.co.uk/iplayer/search?q=Elvis'
    );
  });
});
