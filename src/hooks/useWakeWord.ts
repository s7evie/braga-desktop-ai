import { useEffect, useRef, useState } from 'react';
import {
  arrayBufferToBase64,
  encodeMonoPcm16Wav,
  mergeAndDownsamplePcmTo16k,
} from '../utils/audioWav';

export type WakeMonitorState = 'off' | 'ready' | 'hearing';

interface UseWakeWordOptions {
  enabled: boolean;
  paused: boolean;
  onWakeUtterance: (audioBase64: string, audioMimeType: 'audio/wav') => void;
}

/**
 * Passive hands-free "BRAGA" keyword listener.
 * Driven purely by the Web Audio `onaudioprocess` hardware callback (not rAF),
 * so it stays active even when the Electron window is unfocused or behind other apps.
 * Exposes live mic level + hearing state so the user can visually confirm the mic is active.
 */
export function useWakeWord({
  enabled,
  paused,
  onWakeUtterance,
}: UseWakeWordOptions) {
  const [wakeState, setWakeState] = useState<WakeMonitorState>('off');
  const [wakeLevel, setWakeLevel] = useState(0);
  const [wakeError, setWakeError] = useState<string | null>(null);
  const onWakeRef = useRef(onWakeUtterance);

  useEffect(() => {
    onWakeRef.current = onWakeUtterance;
  }, [onWakeUtterance]);

  useEffect(() => {
    if (!enabled || paused) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let audioCtx: AudioContext | null = null;
    let processor: ScriptProcessorNode | null = null;

    const cleanup = () => {
      if (processor) {
        try {
          processor.onaudioprocess = null;
          processor.disconnect();
        } catch {
          // Ignore
        }
        processor = null;
      }
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      setWakeState('off');
      setWakeLevel(0);
    };

    const startMonitor = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          cleanup();
          return;
        }

        audioCtx = new AudioContext();
        if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
          await audioCtx.resume().catch(() => {});
        }
        const sampleRate = audioCtx.sampleRate || 48000;
        const source = audioCtx.createMediaStreamSource(stream);

        if (
          typeof audioCtx.createScriptProcessor !== 'function' ||
          typeof audioCtx.createGain !== 'function'
        ) {
          return;
        }

        // Keep an analyser attached alongside ScriptProcessor so Chromium never suspends the audio graph
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        source.connect(analyser);

        const bufferSize = 4096;
        const frameDurationMs = (bufferSize / sampleRate) * 1000;

        // Keep ~0.6s pre-roll so the first syllable of "Braga" is never clipped
        const preRoll: Float32Array[] = [];
        let activeChunks: Float32Array[] = [];
        let capturing = false;
        let speechMs = 0;
        let silenceMs = 0;
        let noiseFloor = 0.003;
        let warmupMs = 0;

        processor = audioCtx.createScriptProcessor(bufferSize, 1, 1);
        const silentGain = audioCtx.createGain();
        // Tiny non-zero gain (-100 dB, completely inaudible) prevents Chromium from optimising away the node
        silentGain.gain.value = 0.00001;

        setWakeError(null);
        setWakeState('ready');

        processor.onaudioprocess = (ev) => {
          if (cancelled) return;
          const input = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input);

          let sumSq = 0;
          for (let i = 0; i < copy.length; i++) {
            sumSq += copy[i] * copy[i];
          }
          const rms = Math.sqrt(sumSq / copy.length);
          const visualLevel = Math.min(1, rms * 14);
          setWakeLevel(visualLevel);

          // Calibrate ambient noise floor over the first ~250ms (capped so quiet speech still triggers)
          if (warmupMs < 250) {
            warmupMs += frameDurationMs;
            noiseFloor = Math.min(0.02, noiseFloor * 0.7 + rms * 0.3);
            preRoll.push(copy);
            if (preRoll.length > 7) preRoll.shift();
            return;
          }

          const threshold = Math.min(0.045, Math.max(0.011, noiseFloor * 2.3));

          if (rms > threshold) {
            silenceMs = 0;
            if (!capturing) {
              capturing = true;
              activeChunks = [...preRoll];
              speechMs = 0;
              setWakeState('hearing');
            }
            activeChunks.push(copy);
            speechMs += frameDurationMs;
            if (activeChunks.length > 125) {
              activeChunks = activeChunks.slice(-125);
            }
          } else if (capturing) {
            activeChunks.push(copy);
            silenceMs += frameDurationMs;
            if (silenceMs >= 650) {
              const collected = activeChunks;
              const spokeEnough = speechMs >= 260;
              capturing = false;
              activeChunks = [];
              speechMs = 0;
              silenceMs = 0;
              setWakeState('ready');

              if (spokeEnough) {
                const pcm16k = mergeAndDownsamplePcmTo16k(collected, sampleRate);
                if (pcm16k.length >= 1600) {
                  const wav = encodeMonoPcm16Wav(pcm16k, 16000);
                  onWakeRef.current(arrayBufferToBase64(wav), 'audio/wav');
                }
              }
            }
          } else {
            noiseFloor = Math.min(0.02, noiseFloor * 0.95 + rms * 0.05);
            preRoll.push(copy);
            if (preRoll.length > 7) preRoll.shift();
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      } catch (err) {
        setWakeError(
          err instanceof Error ? err.message : 'Wake microphone unavailable'
        );
        cleanup();
      }
    };

    void startMonitor();
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [enabled, paused]);

  const effectiveState: WakeMonitorState =
    !enabled || paused ? 'off' : wakeState;

  return {
    wakeState: effectiveState,
    wakeLevel: effectiveState === 'off' ? 0 : wakeLevel,
    wakeError,
  };
}
