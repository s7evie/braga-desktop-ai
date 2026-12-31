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
  /** When true (Braga is currently speaking), listen with stricter speech-band threshold to allow mid-sentence Barge-In (BR-01). */
  bargeInMode?: boolean;
  onBargeIn?: () => void;
  onWakeUtterance: (audioBase64: string, audioMimeType: 'audio/wav') => void;
}

/**
 * Passive hands-free voice listener with dual-feature spectral VAD (RMS + ZCR + 300–3400 Hz voice-band energy)
 * and optional mid-sentence Barge-In (BR-01 / BR-03).
 * Driven purely by the Web Audio `onaudioprocess` hardware callback so it stays active even when unfocused.
 */
export function useWakeWord({
  enabled,
  paused,
  bargeInMode = false,
  onBargeIn,
  onWakeUtterance,
}: UseWakeWordOptions) {
  const [wakeState, setWakeState] = useState<WakeMonitorState>('off');
  const [wakeLevel, setWakeLevel] = useState(0);
  const [wakeError, setWakeError] = useState<string | null>(null);

  const onWakeRef = useRef(onWakeUtterance);
  const onBargeInRef = useRef(onBargeIn);
  const pausedRef = useRef(paused);
  const bargeInModeRef = useRef(bargeInMode);

  useEffect(() => {
    onWakeRef.current = onWakeUtterance;
  }, [onWakeUtterance]);

  useEffect(() => {
    onBargeInRef.current = onBargeIn;
  }, [onBargeIn]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    bargeInModeRef.current = bargeInMode;
  }, [bargeInMode]);

  useEffect(() => {
    if (!enabled) return;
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

        // FFT analyser for 300-3400 Hz human voice-band spectral gating (rejects desk thumps & key clicks)
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const freqBins = new Uint8Array(analyser.frequencyBinCount);
        const binHz = sampleRate / analyser.fftSize;
        const voiceLowBin = Math.max(1, Math.floor(300 / binHz));
        const voiceHighBin = Math.min(freqBins.length - 1, Math.ceil(3400 / binHz));

        const bufferSize = 4096;
        const frameDurationMs = (bufferSize / sampleRate) * 1000;

        const preRoll: Float32Array[] = [];
        let activeChunks: Float32Array[] = [];
        let capturing = false;
        let speechMs = 0;
        let silenceMs = 0;
        let noiseFloor = 0.003;
        let warmupMs = 0;
        let bargeInFired = false;

        processor = audioCtx.createScriptProcessor(bufferSize, 1, 1);
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0.00001;

        setWakeError(null);
        setWakeState('ready');

        processor.onaudioprocess = (ev) => {
          if (cancelled) return;

          const isPaused = pausedRef.current;
          const isBargeIn = bargeInModeRef.current;

          if (isPaused && !isBargeIn) {
            if (capturing) {
              capturing = false;
              activeChunks = [];
              speechMs = 0;
              silenceMs = 0;
              bargeInFired = false;
              setWakeState('ready');
            }
            setWakeLevel(0);
            return;
          }

          const input = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input);

          let sumSq = 0;
          let zeroCrossings = 0;
          for (let i = 0; i < copy.length; i++) {
            const s = copy[i];
            sumSq += s * s;
            if (i > 0 && ((copy[i - 1] >= 0 && s < 0) || (copy[i - 1] < 0 && s >= 0))) {
              zeroCrossings++;
            }
          }
          const rms = Math.sqrt(sumSq / copy.length);
          const zcr = zeroCrossings / copy.length;

          // Compute proportion of spectral energy inside human speech formant band (300–3400 Hz)
          let voiceBandSum = 0;
          let totalBandSum = 0;
          if (typeof analyser.getByteFrequencyData === 'function') {
            analyser.getByteFrequencyData(freqBins);
            for (let b = 1; b < freqBins.length; b++) {
              const mag = freqBins[b];
              totalBandSum += mag;
              if (b >= voiceLowBin && b <= voiceHighBin) {
                voiceBandSum += mag;
              }
            }
          }
          const voiceRatio = totalBandSum > 10 ? voiceBandSum / totalBandSum : 0.6;
          // During Barge-In, enforce strict 300-3400 Hz speech formant ratio so loud desk thumps don't interrupt TTS
          const isHumanSpectral = isBargeIn
            ? zcr >= 0.012 && zcr <= 0.36 && voiceRatio >= 0.4
            : zcr >= 0.012 && zcr <= 0.36 && (voiceRatio >= 0.34 || rms > 0.045);

          // Quantise idle visual level below 0.03 to 0 so room silence causes zero background React renders
          const rawVisual = Math.min(1, rms * 14);
          const quantisedVisual = rawVisual <= 0.03 ? 0 : Math.round(rawVisual * 25) / 25;
          setWakeLevel((prev) => (prev === quantisedVisual ? prev : quantisedVisual));

          if (warmupMs < 250) {
            warmupMs += frameDurationMs;
            noiseFloor = Math.min(0.02, noiseFloor * 0.7 + rms * 0.3);
            preRoll.push(copy);
            if (preRoll.length > 7) preRoll.shift();
            return;
          }

          // Stricter threshold while Braga is speaking (Barge-In mode) so speaker echo doesn't self-trigger
          const normalThreshold = Math.min(0.045, Math.max(0.011, noiseFloor * 2.3));
          const bargeInThreshold = Math.min(0.075, Math.max(0.032, noiseFloor * 3.8));
          const activeThreshold = isBargeIn ? bargeInThreshold : normalThreshold;

          const isSpeechFrame = rms > activeThreshold && isHumanSpectral;

          if (isSpeechFrame) {
            silenceMs = 0;
            if (!capturing) {
              capturing = true;
              activeChunks = [...preRoll];
              speechMs = 0;
              bargeInFired = false;
              setWakeState('hearing');
            }
            activeChunks.push(copy);
            speechMs += frameDurationMs;

            // Fire mid-sentence Barge-In once sustained human speech (>240ms) is confirmed over TTS
            if (isBargeIn && !bargeInFired && speechMs >= 240) {
              bargeInFired = true;
              onBargeInRef.current?.();
            }

            if (activeChunks.length > 125) {
              activeChunks = activeChunks.slice(-125);
            }
          } else if (capturing) {
            activeChunks.push(copy);
            silenceMs += frameDurationMs;

            if (silenceMs >= 950 || activeChunks.length >= 120) {
              const durationSpeech = speechMs;
              const chunksToSend = activeChunks;
              capturing = false;
              activeChunks = [];
              speechMs = 0;
              silenceMs = 0;
              bargeInFired = false;
              setWakeState('ready');

              if (durationSpeech >= 260 && (!isBargeIn || durationSpeech >= 300)) {
                const pcm16k = mergeAndDownsamplePcmTo16k(chunksToSend, sampleRate);
                const wavBuf = encodeMonoPcm16Wav(pcm16k, 16000);
                onWakeRef.current(arrayBufferToBase64(wavBuf), 'audio/wav');
              }
            }
          } else {
            // Only adapt ambient noise floor when Braga is quiet (never inflate noise floor from TTS audio)
            if (!isBargeIn) {
              noiseFloor = Math.min(0.02, noiseFloor * 0.96 + rms * 0.04);
            }
            preRoll.push(copy);
            if (preRoll.length > 7) preRoll.shift();
          }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      } catch (err) {
        if (!cancelled) {
          setWakeError(
            err instanceof Error
              ? `Hands-free mic error: ${err.message}`
              : 'Could not start hands-free microphone monitor.'
          );
          setWakeState('off');
        }
      }
    };

    void startMonitor();

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [enabled]);

  return {
    wakeState: enabled ? wakeState : ('off' as WakeMonitorState),
    wakeLevel: enabled && (!paused || bargeInMode) ? wakeLevel : 0,
    wakeError,
  };
}
