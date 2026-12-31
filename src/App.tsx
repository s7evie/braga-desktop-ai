import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type BragaCoreState,
  BragaDesktopHUD,
} from './components/Background/BragaDesktopHUD';
import { AssistantHub } from './components/Hub/AssistantHub';
import { HistoryDrawer } from './components/Hub/HistoryDrawer';
import { SettingsModal } from './components/Hub/SettingsModal';
import { InsightWindowShell } from './components/Windows/InsightWindowShell';
import { useSpeechOutput } from './hooks/useSpeechOutput';
import {
  type CapturedUtterance,
  useVoiceCapture,
} from './hooks/useVoiceCapture';
import { useWakeWord } from './hooks/useWakeWord';
import { getVoxDesk } from './services/voxdeskBridge';
import type {
  ArrangeMode,
  AskAssistantResponse,
  AssistantConfig,
  GroundingSource,
  InsightPayload,
  InsightWindowRecord,
  MemoryFact,
  PendingActionProposal,
  SingleWindowAction,
  SystemTelemetrySnapshot,
  TranscriptLogEntry,
} from './types/assistant';

const INITIAL_CONFIG: AssistantConfig = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
  lmStudioBaseUrl: 'http://localhost:1234/v1',
  lmStudioModel: '',
  voiceOutputEnabled: true,
  voiceProfile: 'scottish-local',
  handsFreeVad: true,
  confirmBeforeEnact: false,
  webSearchEnabled: false,
  wakeWordEnabled: false,
  alwaysListeningMode: false,
  speechRate: 1.25,
  globalShortcut: 'Alt+Space',
  alwaysOnTopHub: false,
  bargeInEnabled: true,
  followUpWindowEnabled: true,
  customVocabulary: '',
};

function buildLaunchWelcomeMessage(date = new Date()): string {
  const hour = date.getHours();
  const salutation =
    hour >= 5 && hour < 12
      ? 'Good morning'
      : hour >= 12 && hour < 18
        ? 'Good afternoon'
        : 'Good evening';
  return `${salutation}, Stevie. Braga is online and ready for your directives.`;
}

function StandaloneInsightWindow({ windowId }: { windowId: string }) {
  const voxdesk = getVoxDesk();
  const [record, setRecord] = useState<InsightWindowRecord | null>(null);
  const [childConfig, setChildConfig] = useState<AssistantConfig>(INITIAL_CONFIG);
  const { speak } = useSpeechOutput();

  useEffect(() => {
    if (typeof voxdesk.getConfig === 'function') {
      void Promise.resolve(voxdesk.getConfig()).then((cfg) => {
        if (cfg) setChildConfig(cfg);
      });
    }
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
        BRAGA // INITIALISING INSIGHT MODULE…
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
          void voxdesk
            .ask({ text: prompt, focusedWindowId: id })
            .then((res) => {
              if (res.spokenReply) {
                speak(res.spokenReply, {
                  enabled: childConfig.voiceOutputEnabled,
                  rate: childConfig.speechRate,
                  ttsAudioBase64: res.ttsAudioBase64,
                  ttsMimeType: res.ttsMimeType,
                });
              }
            })
            .catch(() => {});
        }}
        onAskWithImage={(prompt, imageBase64, id) => {
          void voxdesk
            .ask({
              text: prompt,
              imageBase64,
              imageMimeType: 'image/jpeg',
              focusedWindowId: id,
              skipConfirmation: true,
            })
            .then((res) => {
              if (res.spokenReply) {
                speak(res.spokenReply, {
                  enabled: childConfig.voiceOutputEnabled,
                  rate: childConfig.speechRate,
                  ttsAudioBase64: res.ttsAudioBase64,
                  ttsMimeType: res.ttsMimeType,
                });
              }
            })
            .catch(() => {});
        }}
        onTimerCompleted={(label) => {
          const msg = `Stevie, your ${label} timer has finished.`;
          void (voxdesk.previewVoice
            ? voxdesk.previewVoice({
                text: msg,
                voiceProfile: childConfig.voiceProfile,
                speechRate: childConfig.speechRate,
              })
            : Promise.resolve<{ ttsAudioBase64?: string; ttsMimeType?: string }>({})
          ).then((preview) => {
            speak(msg, {
              enabled: childConfig.voiceOutputEnabled,
              rate: childConfig.speechRate,
              ttsAudioBase64: preview.ttsAudioBase64,
              ttsMimeType: preview.ttsMimeType,
            });
          });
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
  const [welcomeReady, setWelcomeReady] = useState(false);
  const [wakeChecking, setWakeChecking] = useState(false);
  const [wakeHeardHint, setWakeHeardHint] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyInitialTab, setHistoryInitialTab] = useState<'history' | 'memory'>('history');
  const [historyEntries, setHistoryEntries] = useState<TranscriptLogEntry[]>([]);
  const [memories, setMemories] = useState<MemoryFact[]>([]);
  const [historyFilePath, setHistoryFilePath] = useState<string | null>(null);
  const [followUpActive, setFollowUpActive] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [pendingProposal, setPendingProposal] =
    useState<PendingActionProposal | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetrySnapshot | null>(null);
  const [latestReply, setLatestReply] = useState<{
    query: string;
    spokenReply: string;
    providerUsed: string;
    latencyMs: number;
    groundingSources?: GroundingSource[];
  } | null>(null);

  const { isSpeaking, speak, stopSpeaking } = useSpeechOutput();
  const hasWelcomedRef = useRef(false);
  const wakeInFlightRef = useRef(false);
  const pendingAutoListenRef = useRef(false);
  const pendingFollowUpRef = useRef(false);
  const followUpTimerRef = useRef<number | null>(null);
  const prevSpeakingRef = useRef(false);

  useEffect(() => {
    const onHash = () => setRouteHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const windowMatch = routeHash.match(/^#\/window\/([a-zA-Z0-9_-]+)/);

  useEffect(() => {
    if (windowMatch) return;
    let cancelled = false;

    void voxdesk.getConfig().then(async (loadedConfig) => {
      if (cancelled) return;
      setConfig(loadedConfig);

      if (!hasWelcomedRef.current) {
        const welcomeText = buildLaunchWelcomeMessage();
        const started = Date.now();
        let ttsAudioBase64: string | undefined;
        let ttsMimeType: string | undefined;

        if (loadedConfig.voiceOutputEnabled && voxdesk.previewVoice) {
          try {
            const preview = await voxdesk.previewVoice({
              text: welcomeText,
              voiceProfile: loadedConfig.voiceProfile,
              speechRate: loadedConfig.speechRate,
            });
            ttsAudioBase64 = preview.ttsAudioBase64;
            ttsMimeType = preview.ttsMimeType;
          } catch {
            // Fall back cleanly to system UK speechSynthesis
          }
        }

        if (cancelled || hasWelcomedRef.current) return;
        hasWelcomedRef.current = true;
        setLatestReply((prev) =>
          prev ?? {
            query: 'SYSTEM BOOT',
            spokenReply: welcomeText,
            providerUsed: 'braga',
            latencyMs: Date.now() - started,
          }
        );

        if (loadedConfig.voiceOutputEnabled) {
          speak(welcomeText, {
            enabled: true,
            rate: loadedConfig.speechRate,
            ttsAudioBase64,
            ttsMimeType,
          });
        }
        setWelcomeReady(true);
      }
    });
    void voxdesk.getWindows().then((list) => {
      if (!cancelled) setWindows(list);
    });
    if (voxdesk.getHistory) {
      void voxdesk.getHistory().then((entries) => {
        if (!cancelled) setHistoryEntries(entries);
      });
    }
    if (voxdesk.getMemories) {
      void voxdesk.getMemories().then((list) => {
        if (!cancelled) setMemories(list);
      });
    }
    if (voxdesk.getHistoryPath) {
      void voxdesk.getHistoryPath().then((filePath) => {
        if (!cancelled) setHistoryFilePath(filePath);
      });
    }

    const unsub = voxdesk.onWindowsChanged((updatedList) => {
      setWindows(updatedList);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [speak, voxdesk, windowMatch]);

  // Poll live PC telemetry for the HUD side rails
  useEffect(() => {
    if (windowMatch) return;
    let active = true;
    const poll = () => {
      void voxdesk
        .getTelemetry()
        .then((snap) => {
          if (active) setTelemetry(snap);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 4000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [voxdesk, windowMatch]);

  const refreshHistory = useCallback(() => {
    if (voxdesk.getHistory) {
      void voxdesk
        .getHistory()
        .then((entries) => setHistoryEntries(entries))
        .catch(() => {});
    }
    if (voxdesk.getMemories) {
      void voxdesk
        .getMemories()
        .then((list) => setMemories(list))
        .catch(() => {});
    }
  }, [voxdesk]);

  const closeFollowUpWindow = useCallback(() => {
    if (followUpTimerRef.current !== null) {
      window.clearTimeout(followUpTimerRef.current);
      followUpTimerRef.current = null;
    }
    setFollowUpActive(false);
  }, []);

  const openFollowUpWindow = useCallback(() => {
    if (followUpTimerRef.current !== null) {
      window.clearTimeout(followUpTimerRef.current);
    }
    setFollowUpActive(true);
    followUpTimerRef.current = window.setTimeout(() => {
      followUpTimerRef.current = null;
      setFollowUpActive(false);
    }, 8000);
  }, []);

  useEffect(() => {
    return () => {
      if (followUpTimerRef.current !== null) {
        window.clearTimeout(followUpTimerRef.current);
      }
    };
  }, []);

  const applyAssistantResponse = useCallback(
    (res: AskAssistantResponse) => {
      refreshHistory();
      if (res.ignored) return;
      if (res.updatedConfig) {
        setConfig(res.updatedConfig);
      }
      setWindows(res.windows);
      if (res.openHistoryDrawer) {
        setHistoryInitialTab(res.openMemoryTab ? 'memory' : 'history');
        setHistoryOpen(true);
      }
      setPendingProposal(res.awaitingConfirmation ? res.pendingProposal ?? null : null);
      setLatestReply({
        query: res.transcript,
        spokenReply: res.spokenReply,
        providerUsed: res.providerUsed,
        latencyMs: res.latencyMs,
        groundingSources: res.groundingSources,
      });
      if (res.error) {
        setErrorBanner(res.error);
      }
      if (res.wakeActivated) {
        pendingAutoListenRef.current = true;
      }

      const effectiveCfg = res.updatedConfig ?? config;
      const effectiveVoiceEnabled = effectiveCfg.voiceOutputEnabled;
      const effectiveSpeechRate = effectiveCfg.speechRate;

      // Queue 8s hands-free follow-up window in Keyword mode after a normal reply (BR-05)
      const allowFollowUp =
        Boolean(effectiveCfg.wakeWordEnabled) &&
        !effectiveCfg.alwaysListeningMode &&
        effectiveCfg.followUpWindowEnabled !== false &&
        !res.endFollowUpWindow &&
        !res.wakeActivated &&
        !res.error;

      if (res.endFollowUpWindow) {
        pendingFollowUpRef.current = false;
        closeFollowUpWindow();
      } else if (allowFollowUp) {
        if (effectiveVoiceEnabled && res.spokenReply) {
          pendingFollowUpRef.current = true;
        } else {
          openFollowUpWindow();
        }
      }

      if (res.spokenReply) {
        speak(res.spokenReply, {
          enabled: effectiveVoiceEnabled,
          rate: effectiveSpeechRate,
          ttsAudioBase64: res.ttsAudioBase64,
          ttsMimeType: res.ttsMimeType,
        });
      }
    },
    [closeFollowUpWindow, config, openFollowUpWindow, refreshHistory, speak]
  );

  const handleSubmitQuery = useCallback(
    async (payload: {
      text?: string;
      audioBase64?: string;
      audioMimeType?: string;
      imageBase64?: string;
      imageMimeType?: string;
      focusedWindowId?: string;
      wakeWordMode?: boolean;
      skipConfirmation?: boolean;
    }): Promise<AskAssistantResponse | null> => {
      setIsBusy(true);
      setErrorBanner(null);
      try {
        const res = await voxdesk.ask(payload);
        applyAssistantResponse(res);
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
        return null;
      } finally {
        setIsBusy(false);
      }
    },
    [applyAssistantResponse, voxdesk]
  );

  const handleConfirmProposal = useCallback(
    async (proposalId: string) => {
      setIsBusy(true);
      setErrorBanner(null);
      try {
        const res = await voxdesk.confirmPendingActions(proposalId);
        applyAssistantResponse(res);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [applyAssistantResponse, voxdesk]
  );

  const handleCancelProposal = useCallback(async () => {
    setPendingProposal(null);
    await voxdesk.cancelPendingActions();
  }, [voxdesk]);

  const handleClearMemory = useCallback(async () => {
    await voxdesk.clearHistory();
    setHistoryEntries([]);
    setPendingProposal(null);
  }, [voxdesk]);

  const handleCaptureScreenAndAsk = useCallback(
    async (prompt?: string) => {
      stopSpeaking();
      if (!voxdesk.captureScreen) {
        setErrorBanner('Screen capture is only available in the Electron desktop app.');
        return;
      }
      setIsBusy(true);
      setErrorBanner(null);
      try {
        const snap = await voxdesk.captureScreen();
        if (!snap) {
          setErrorBanner('Could not capture the desktop screen.');
          return;
        }
        const res = await voxdesk.ask({
          text:
            prompt ||
            'Look at my screen and briefly explain what you see or any issue visible.',
          imageBase64: snap.imageBase64,
          imageMimeType: snap.imageMimeType,
          skipConfirmation: true,
        });
        applyAssistantResponse(res);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        setIsBusy(false);
      }
    },
    [applyAssistantResponse, stopSpeaking, voxdesk]
  );

  const handleTimerCompleted = useCallback(
    (label: string) => {
      const msg = `Stevie, your ${label} timer has finished.`;
      setLatestReply({
        query: 'TIMER COMPLETE',
        spokenReply: msg,
        providerUsed: 'braga',
        latencyMs: 0,
      });
      if (!config.voiceOutputEnabled) return;
      void (voxdesk.previewVoice
        ? voxdesk.previewVoice({
            text: msg,
            voiceProfile: config.voiceProfile,
            speechRate: config.speechRate,
          })
        : Promise.resolve<{ ttsAudioBase64?: string; ttsMimeType?: string }>({})
      ).then((preview) => {
        speak(msg, {
          enabled: true,
          rate: config.speechRate,
          ttsAudioBase64: preview.ttsAudioBase64,
          ttsMimeType: preview.ttsMimeType,
        });
      });
    },
    [config.speechRate, config.voiceOutputEnabled, config.voiceProfile, speak, voxdesk]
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
    speechDetected,
    liveTranscript,
    waveformBars,
    micError,
    clearMicError,
    startListening,
    toggleListening,
  } = useVoiceCapture({
    autoStopOnSilence: config.handsFreeVad,
    disableSpeechRecognition: config.provider === 'lmstudio' || voxdesk.isElectron,
    onUtteranceReady: handleUtteranceReady,
  });

  const bargedInRef = useRef(false);
  const wakeHintTimerRef = useRef<number | null>(null);
  const [ttsCooldown, setTtsCooldown] = useState(false);

  // Brief post-speech acoustic tail cooldown so speaker reverberation doesn't immediately self-trigger mic
  useEffect(() => {
    const wasSpeaking = prevSpeakingRef.current;
    prevSpeakingRef.current = isSpeaking;

    if (wasSpeaking && !isSpeaking) {
      setTtsCooldown(true);
      const t = window.setTimeout(() => setTtsCooldown(false), 280);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [isSpeaking]);

  // When Braga finishes speaking: auto-open mic after bare "Braga", or open the 8s follow-up window (BR-05)
  useEffect(() => {
    if (pendingAutoListenRef.current) {
      if (!config.voiceOutputEnabled) {
        pendingAutoListenRef.current = false;
        void startListening();
      } else if (!isSpeaking && !ttsCooldown) {
        pendingAutoListenRef.current = false;
        void startListening();
      }
      return;
    }

    if (pendingFollowUpRef.current && !isSpeaking && !ttsCooldown) {
      pendingFollowUpRef.current = false;
      openFollowUpWindow();
    }
  }, [config.voiceOutputEnabled, isSpeaking, openFollowUpWindow, startListening, ttsCooldown]);

  const handleToggleVoice = useCallback(() => {
    pendingAutoListenRef.current = false;
    pendingFollowUpRef.current = false;
    bargedInRef.current = false;
    closeFollowUpWindow();
    stopSpeaking();
    toggleListening();
  }, [closeFollowUpWindow, stopSpeaking, toggleListening]);

  // Silent background wake-word, follow-up window, barge-in, or always-listening dispatch
  const handleWakeUtterance = useCallback(
    async (audioBase64: string, audioMimeType: 'audio/wav') => {
      if (wakeInFlightRef.current) return;
      wakeInFlightRef.current = true;
      const alwaysOn = Boolean(config.alwaysListeningMode);
      const fromBargeIn = bargedInRef.current;
      bargedInRef.current = false;
      const inFollowUp = !alwaysOn && (followUpActive || fromBargeIn);
      if (followUpActive) {
        closeFollowUpWindow();
      }
      setWakeChecking(true);
      try {
        const res = await voxdesk.ask({
          audioBase64,
          audioMimeType,
          wakeWordMode: !alwaysOn && !inFollowUp,
          continuousListenMode: alwaysOn,
          followUpMode: inFollowUp,
        });
        if (res.ignored) {
          refreshHistory();
          if (!alwaysOn && !inFollowUp && res.ignoredTranscript) {
            setWakeHeardHint(res.ignoredTranscript);
            if (wakeHintTimerRef.current) window.clearTimeout(wakeHintTimerRef.current);
            wakeHintTimerRef.current = window.setTimeout(() => {
              setWakeHeardHint((curr) =>
                curr === res.ignoredTranscript ? null : curr
              );
            }, 4000);
          }
        } else {
          setWakeHeardHint(null);
          applyAssistantResponse(res);
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      } finally {
        wakeInFlightRef.current = false;
        setWakeChecking(false);
      }
    },
    [
      applyAssistantResponse,
      closeFollowUpWindow,
      config.alwaysListeningMode,
      followUpActive,
      refreshHistory,
      voxdesk,
    ]
  );

  // Hands-free mic monitor: Keyword ("Braga"), 8s Follow-Up Window, Always Listening, + Mid-Sentence Barge-In (BR-01)
  const { wakeState, wakeLevel, wakeError } = useWakeWord({
    enabled:
      !windowMatch &&
      welcomeReady &&
      (config.wakeWordEnabled || config.alwaysListeningMode),
    paused: isListening || isBusy || isSpeaking || ttsCooldown,
    bargeInMode:
      Boolean(config.bargeInEnabled !== false) &&
      isSpeaking &&
      !isListening &&
      !isBusy,
    onBargeIn: () => {
      pendingFollowUpRef.current = false;
      bargedInRef.current = true;
      stopSpeaking();
    },
    onWakeUtterance: (audioBase64, audioMimeType) => {
      void handleWakeUtterance(audioBase64, audioMimeType);
    },
  });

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

  // Feed subtle live mic reactivity into the waveform while wake-word monitor is active
  const displayWaveformBars =
    !isListening && wakeLevel > 0.03
      ? waveformBars.map((_, idx) => {
          const centreWeight =
            1 - Math.abs(idx - (waveformBars.length - 1) / 2) / (waveformBars.length / 2);
          return Math.max(0.08, Math.min(1, wakeLevel * (0.45 + centreWeight * 0.75)));
        })
      : waveformBars;

  return (
    <main className="workspace-root">
      {/* Persistent Full-Bleed JARVIS-Inspired BRAGA Desktop Background Display */}
      <BragaDesktopHUD
        coreState={coreState}
        waveformBars={displayWaveformBars}
        windowCount={windows.length}
        hasVisibleWindows={!voxdesk.isElectron && visibleWindows.length > 0}
        config={config}
        isElectron={voxdesk.isElectron}
        latestLatencyMs={latestReply?.latencyMs}
        telemetry={telemetry}
        historyCount={
          historyEntries.filter((e) => e.kind === 'exchange').length
        }
        onToggleVoice={handleToggleVoice}
        onToggleWakeWord={() => {
          // Cycle cleanly: Keyword "Braga" -> Always Listening -> Off -> Keyword "Braga"
          if (config.alwaysListeningMode) {
            void handleSaveConfig({
              wakeWordEnabled: false,
              alwaysListeningMode: false,
            });
          } else if (config.wakeWordEnabled) {
            void handleSaveConfig({
              wakeWordEnabled: true,
              alwaysListeningMode: true,
            });
          } else {
            void handleSaveConfig({
              wakeWordEnabled: true,
              alwaysListeningMode: false,
            });
          }
        }}
        onOpenHistory={() => {
          refreshHistory();
          setHistoryInitialTab('history');
          setHistoryOpen(true);
        }}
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
              onAskWithImage={(prompt, imageBase64, winId) => {
                stopSpeaking();
                void handleSubmitQuery({
                  text: prompt,
                  imageBase64,
                  imageMimeType: 'image/jpeg',
                  focusedWindowId: winId,
                  skipConfirmation: true,
                });
              }}
              onTimerCompleted={handleTimerCompleted}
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
          speechDetected={speechDetected}
          wakeState={wakeState}
          wakeChecking={wakeChecking}
          wakeHeardHint={wakeHeardHint}
          followUpActive={followUpActive}
          isSpeaking={isSpeaking}
          liveTranscript={liveTranscript}
          waveformBars={displayWaveformBars}
          micError={micError || wakeError}
          errorBanner={errorBanner}
          pendingProposal={pendingProposal}
          latestReply={latestReply}
          onToggleListening={handleToggleVoice}
          onStopSpeaking={stopSpeaking}
          onSendTextCommand={async (text) => {
            stopSpeaking();
            await handleSubmitQuery({ text });
          }}
          onCaptureScreenAndAsk={
            voxdesk.captureScreen ? handleCaptureScreenAndAsk : undefined
          }
          onConfirmProposal={handleConfirmProposal}
          onCancelProposal={handleCancelProposal}
          onOpenExternal={(url) => void voxdesk.openExternal?.(url)}
          onDismissError={() => {
            clearMicError();
            setErrorBanner(null);
          }}
          onWindowAction={handleWindowAction}
        />
      </div>

      {historyOpen && (
        <HistoryDrawer
          entries={historyEntries}
          memories={memories}
          initialTab={historyInitialTab}
          historyFilePath={historyFilePath}
          isElectron={voxdesk.isElectron}
          onRerun={(transcript) => {
            stopSpeaking();
            void handleSubmitQuery({ text: transcript });
          }}
          onClear={handleClearMemory}
          onAddMemory={
            voxdesk.addMemory
              ? async (text) => {
                  await voxdesk.addMemory?.(text);
                  refreshHistory();
                }
              : undefined
          }
          onDeleteMemory={
            voxdesk.deleteMemory
              ? async (id) => {
                  const next = await voxdesk.deleteMemory?.(id);
                  if (next) setMemories(next);
                }
              : undefined
          }
          onClearMemories={
            voxdesk.clearMemories
              ? async () => {
                  await voxdesk.clearMemories?.();
                  setMemories([]);
                }
              : undefined
          }
          onRevealFile={
            voxdesk.revealHistoryFile
              ? async () => {
                  await voxdesk.revealHistoryFile?.();
                }
              : undefined
          }
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          config={config}
          isElectron={voxdesk.isElectron}
          onSave={handleSaveConfig}
          onListLmStudioModels={voxdesk.listLmStudioModels}
          onTestVoice={async (voiceProfile, speechRate) => {
            const sample =
              'Braga online, Stevie. Scottish neural voice calibrated and ready for your directives.';
            const preview = voxdesk.previewVoice
              ? await voxdesk.previewVoice({
                  text: sample,
                  voiceProfile,
                  speechRate,
                })
              : {};
            speak(sample, {
              enabled: true,
              rate: speechRate,
              ttsAudioBase64: preview.ttsAudioBase64,
              ttsMimeType: preview.ttsMimeType,
            });
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </main>
  );
}

export default App;
