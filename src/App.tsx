import { useCallback, useEffect, useState } from 'react';
import {
  type BragaCoreState,
  BragaDesktopHUD,
} from './components/Background/BragaDesktopHUD';
import { AssistantHub } from './components/Hub/AssistantHub';
import { SettingsModal } from './components/Hub/SettingsModal';
import { InsightWindowShell } from './components/Windows/InsightWindowShell';
import { useSpeechOutput } from './hooks/useSpeechOutput';
import {
  type CapturedUtterance,
  useVoiceCapture,
} from './hooks/useVoiceCapture';
import { getVoxDesk } from './services/voxdeskBridge';
import type {
  ArrangeMode,
  AskAssistantResponse,
  AssistantConfig,
  InsightPayload,
  InsightWindowRecord,
  SingleWindowAction,
} from './types/assistant';

const INITIAL_CONFIG: AssistantConfig = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  voiceOutputEnabled: true,
  handsFreeVad: false,
  speechRate: 1.0,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
};

function StandaloneInsightWindow({ windowId }: { windowId: string }) {
  const voxdesk = getVoxDesk();
  const [record, setRecord] = useState<InsightWindowRecord | null>(null);

  useEffect(() => {
    void voxdesk.getWindowById(windowId).then((found) => {
      if (found) setRecord(found);
    });
    const unsub = voxdesk.onWindowDataUpdated((updated) => {
      if (updated.id === windowId) {
        setRecord(updated);
      }
    });
    return unsub;
  }, [voxdesk, windowId]);

  if (!record) {
    return (
      <main
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-secondary)',
          fontFamily: 'var(--font-mono)',
        }}
      >
        BRAGA // INITIALIZING INSIGHT MODULE…
      </main>
    );
  }

  return (
    <main style={{ width: '100vw', height: '100vh' }}>
      <InsightWindowShell
        record={record}
        standalone
        onAction={(action, id) => {
          void voxdesk.windowAction(action, id);
        }}
        onUpdatePayload={(id, payload) => {
          setRecord((prev) => (prev ? { ...prev, payload } : prev));
          void voxdesk.updateWindowPayload(id, payload);
        }}
        onAskFollowUp={(prompt, id) => {
          void voxdesk.ask({ text: prompt, focusedWindowId: id });
        }}
      />
    </main>
  );
}

export function App() {
  const voxdesk = getVoxDesk();
  const [routeHash, setRouteHash] = useState(() => window.location.hash);
  const [windows, setWindows] = useState<InsightWindowRecord[]>([]);
  const [config, setConfig] = useState<AssistantConfig>(INITIAL_CONFIG);
  const [isBusy, setIsBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [latestReply, setLatestReply] = useState<{
    query: string;
    spokenReply: string;
    providerUsed: string;
    latencyMs: number;
  } | null>(null);

  const { isSpeaking, speak, stopSpeaking } = useSpeechOutput();

  useEffect(() => {
    const onHash = () => setRouteHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const windowMatch = routeHash.match(/^#\/window\/([a-zA-Z0-9_-]+)/);

  useEffect(() => {
    if (windowMatch) return;
    void voxdesk.getConfig().then(setConfig);
    void voxdesk.getWindows().then(setWindows);

    const unsub = voxdesk.onWindowsChanged((updatedList) => {
      setWindows(updatedList);
    });
    return unsub;
  }, [voxdesk, windowMatch]);

  const handleSubmitQuery = useCallback(
    async (payload: {
      text?: string;
      audioBase64?: string;
      audioMimeType?: string;
      focusedWindowId?: string;
    }): Promise<AskAssistantResponse | null> => {
      setIsBusy(true);
      setErrorBanner(null);
      try {
        const res = await voxdesk.ask(payload);
        setWindows(res.windows);
        setLatestReply({
          query: res.transcript,
          spokenReply: res.spokenReply,
          providerUsed: res.providerUsed,
          latencyMs: res.latencyMs,
        });
        if (res.error) {
          setErrorBanner(res.error);
        }
        if (res.spokenReply) {
          speak(res.spokenReply, {
            enabled: config.voiceOutputEnabled,
            rate: config.speechRate,
            ttsAudioBase64: res.ttsAudioBase64,
            ttsMimeType: res.ttsMimeType,
          });
        }
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
        return null;
      } finally {
        setIsBusy(false);
      }
    },
    [config.speechRate, config.voiceOutputEnabled, speak, voxdesk]
  );

  const handleUtteranceReady = useCallback(
    async (utterance: CapturedUtterance) => {
      await handleSubmitQuery({
        text: utterance.transcript || undefined,
        audioBase64: utterance.audioBase64,
        audioMimeType: utterance.audioMimeType,
      });
    },
    [handleSubmitQuery]
  );

  const {
    isListening,
    liveTranscript,
    waveformBars,
    micError,
    clearMicError,
    toggleListening,
  } = useVoiceCapture({
    autoStopOnSilence: config.handsFreeVad,
    onUtteranceReady: handleUtteranceReady,
  });

  const handleToggleVoice = useCallback(() => {
    stopSpeaking();
    toggleListening();
  }, [stopSpeaking, toggleListening]);

  // Bind global hotkey (Alt+Space) to toggle Braga voice listening
  useEffect(() => {
    if (windowMatch) return;
    const unsub = voxdesk.onHotkeyTriggered(() => {
      handleToggleVoice();
    });
    return unsub;
  }, [handleToggleVoice, voxdesk, windowMatch]);

  const handleWindowAction = useCallback(
    (action: SingleWindowAction, id: string) => {
      void voxdesk.windowAction(action, id).then(setWindows);
    },
    [voxdesk]
  );

  const handleArrangeWindows = useCallback(
    (mode: ArrangeMode) => {
      void voxdesk.arrangeWindows(mode).then(setWindows);
    },
    [voxdesk]
  );

  const handleUpdatePayload = useCallback(
    (id: string, payload: InsightPayload) => {
      void voxdesk.updateWindowPayload(id, payload);
    },
    [voxdesk]
  );

  const handleSaveConfig = useCallback(
    async (partial: Partial<AssistantConfig>) => {
      const saved = await voxdesk.saveConfig(partial);
      setConfig(saved);
    },
    [voxdesk]
  );

  if (windowMatch) {
    return <StandaloneInsightWindow windowId={windowMatch[1]} />;
  }

  const visibleWindows = windows.filter((w) => !w.minimized);
  const coreState: BragaCoreState = isListening
    ? 'listening'
    : isBusy
      ? 'synthesizing'
      : isSpeaking
        ? 'speaking'
        : 'standby';

  return (
    <main className="workspace-root">
      {/* Persistent Full-Bleed JARVIS-Inspired BRAGA Desktop Background Display */}
      <BragaDesktopHUD
        coreState={coreState}
        waveformBars={waveformBars}
        windowCount={windows.length}
        hasVisibleWindows={!voxdesk.isElectron && visibleWindows.length > 0}
        config={config}
        isElectron={voxdesk.isElectron}
        latestLatencyMs={latestReply?.latencyMs}
        onToggleVoice={handleToggleVoice}
        onArrangeWindows={handleArrangeWindows}
        onToggleMute={() => {
          if (isSpeaking) stopSpeaking();
          void handleSaveConfig({
            voiceOutputEnabled: !config.voiceOutputEnabled,
          });
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onHubControl={
          voxdesk.isElectron && voxdesk.hubControl
            ? (action) => void voxdesk.hubControl?.(action)
            : undefined
        }
      />

      {/* Floating Insight Windows Layer (Browser Stage; in Electron each opens as its own OS BrowserWindow over Braga) */}
      <section className="desktop-stage" aria-label="Braga Floating Insight Windows">
        {!voxdesk.isElectron &&
          visibleWindows.map((win, idx) => (
            <InsightWindowShell
              key={win.id}
              record={win}
              zIndex={20 + idx}
              onAction={handleWindowAction}
              onUpdatePayload={handleUpdatePayload}
              onAskFollowUp={(prompt, winId) => {
                stopSpeaking();
                void handleSubmitQuery({
                  text: prompt,
                  focusedWindowId: winId,
                });
              }}
            />
          ))}
      </section>

      {/* Anchored Bottom Voice Directive Console */}
      <div className="hub-dock-wrapper">
        <AssistantHub
          windows={windows}
          config={config}
          isBusy={isBusy}
          isListening={isListening}
          isSpeaking={isSpeaking}
          liveTranscript={liveTranscript}
          waveformBars={waveformBars}
          micError={micError}
          errorBanner={errorBanner}
          latestReply={latestReply}
          onToggleListening={handleToggleVoice}
          onStopSpeaking={stopSpeaking}
          onSendTextCommand={async (text) => {
            stopSpeaking();
            await handleSubmitQuery({ text });
          }}
          onDismissError={() => {
            clearMicError();
            setErrorBanner(null);
          }}
          onWindowAction={handleWindowAction}
        />
      </div>

      {settingsOpen && (
        <SettingsModal
          config={config}
          isElectron={voxdesk.isElectron}
          onSave={handleSaveConfig}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </main>
  );
}

export default App;
