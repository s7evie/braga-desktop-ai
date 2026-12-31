import { useCallback, useEffect, useRef, useState } from 'react';
import {
  arrayBufferToBase64,
  encodeMonoPcm16Wav,
  mergeAndDownsamplePcmTo16k,
  transcodeBlobToWavBase64,
} from '../utils/audioWav';

export interface CapturedUtterance {
  transcript: string;
  audioBase64?: string;
  audioMimeType?: string;
}

interface UseVoiceCaptureOptions {
  autoStopOnSilence?: boolean;
  silenceDurationMs?: number;
  disableSpeechRecognition?: boolean;
  onUtteranceReady: (utterance: CapturedUtterance) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

const BAR_COUNT = 28;
const IDLE_BARS = Array.from({ length: BAR_COUNT }, () => 0.08);

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function useVoiceCapture({
  autoStopOnSilence = true,
  silenceDurationMs = 1200,
  disableSpeechRecognition = false,
  onUtteranceReady,
}: UseVoiceCaptureOptions) {
  const [isListening, setIsListening] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [waveformBars, setWaveformBars] = useState<number[]>(IDLE_BARS);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const pcmChunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(48000);
  const rafRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const transcriptRef = useRef('');
  const hasSpokenRef = useRef(false);
  const speechActiveMsRef = useRef(0);
  const listenStartRef = useRef<number>(0);
  const noiseFloorRef = useRef<number>(0.008);
  const lastTickRef = useRef<number>(0);
  const silenceStartRef = useRef<number | null>(null);
  const stoppingRef = useRef(false);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const onUtteranceRef = useRef(onUtteranceReady);

  useEffect(() => {
    onUtteranceRef.current = onUtteranceReady;
  }, [onUtteranceReady]);

  const cleanupAudioResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore already-stopped recognition
      }
      recognitionRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setWaveformBars(IDLE_BARS);
  }, []);

  const stopListening = useCallback((cancelOnly = false) => {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    setIsListening(false);
    setSpeechDetected(false);

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      if (cancelOnly) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          // Ignore
        }
        cleanupAudioResources();
        setLiveTranscript('');
        transcriptRef.current = '';
        stoppingRef.current = false;
        return;
      }

      recorder.onstop = async () => {
        const rawMime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: rawMime });
        const finalTranscript = transcriptRef.current.trim();
        const capturedPcm = pcmChunksRef.current;
        const capturedRate = sampleRateRef.current;
        pcmChunksRef.current = [];
        cleanupAudioResources();

        let audioBase64: string | undefined;
        let audioMimeType = rawMime.split(';')[0] || 'audio/webm';

        // Prefer direct PCM -> 16kHz mono WAV encoding (100% compatible with Gemini & OpenAI)
        const pcm16k = mergeAndDownsamplePcmTo16k(capturedPcm, capturedRate);
        if (pcm16k.length >= 2400) {
          const wavBuf = encodeMonoPcm16Wav(pcm16k, 16000);
          audioBase64 = arrayBufferToBase64(wavBuf);
          audioMimeType = 'audio/wav';
        } else if (blob.size > 400) {
          const wav = await transcodeBlobToWavBase64(blob);
          if (wav) {
            audioBase64 = wav.audioBase64;
            audioMimeType = wav.audioMimeType;
          } else {
            try {
              audioBase64 = await blobToBase64(blob);
            } catch {
              audioBase64 = undefined;
            }
          }
        }

        setLiveTranscript('');
        transcriptRef.current = '';
        stoppingRef.current = false;

        if (finalTranscript || audioBase64) {
          onUtteranceRef.current({
            transcript: finalTranscript,
            audioBase64,
            audioMimeType,
          });
        } else {
          setMicError(
            'No speech audio captured — speak clearly before clicking stop.'
          );
        }
      };

      try {
        recorder.stop();
      } catch {
        cleanupAudioResources();
        stoppingRef.current = false;
      }
    } else {
      const finalTranscript = transcriptRef.current.trim();
      cleanupAudioResources();
      setLiveTranscript('');
      transcriptRef.current = '';
      stoppingRef.current = false;
      if (!cancelOnly && finalTranscript) {
        onUtteranceRef.current({ transcript: finalTranscript });
      }
    }
  }, [cleanupAudioResources]);

  const startListening = useCallback(async () => {
    if (isListening || stoppingRef.current || startingRef.current) return;
    startingRef.current = true;
    setMicError(null);
    setLiveTranscript('');
    transcriptRef.current = '';
    chunksRef.current = [];
    pcmChunksRef.current = [];
    hasSpokenRef.current = false;
    setSpeechDetected(false);
    speechActiveMsRef.current = 0;
    listenStartRef.current = performance.now();
    lastTickRef.current = performance.now();
    noiseFloorRef.current = 0.008;
    silenceStartRef.current = null;

    if (!navigator.mediaDevices?.getUserMedia) {
      startingRef.current = false;
      setMicError('Microphone API unavailable in this browser context. Use the command input below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        startingRef.current = false;
        return;
      }
      mediaStreamRef.current = stream;

      // 1. Web Audio API frequency & RMS analyser for live waveform + VAD + direct PCM WAV capture
      const audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        await audioCtx.resume().catch(() => {});
      }
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        void audioCtx.close().catch(() => {});
        startingRef.current = false;
        return;
      }
      audioCtxRef.current = audioCtx;
      sampleRateRef.current = audioCtx.sampleRate || 48000;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.76;
      source.connect(analyser);

      if (
        typeof audioCtx.createScriptProcessor === 'function' &&
        typeof audioCtx.createGain === 'function'
      ) {
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0.00001; // Inaudible (-100 dB) so Chromium keeps ScriptProcessor active
        processor.onaudioprocess = (ev) => {
          const input = ev.inputBuffer.getChannelData(0);
          pcmChunksRef.current.push(new Float32Array(input));
          // Cap capture buffer at ~60s to prevent unbounded memory growth
          if (pcmChunksRef.current.length > 720) {
            pcmChunksRef.current.shift();
          }
        };
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);
        processorRef.current = processor;
      }

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const timeData = new Uint8Array(analyser.fftSize);

      const tick = () => {
        analyser.getByteFrequencyData(freqData);
        analyser.getByteTimeDomainData(timeData);

        const bars: number[] = [];
        const usableBins = Math.min(freqData.length, 44);
        for (let i = 0; i < BAR_COUNT; i++) {
          const binIdx = Math.floor((i / BAR_COUNT) * usableBins);
          const norm = Math.max(0.08, Math.min(1, freqData[binIdx] / 235));
          bars.push(norm);
        }
        setWaveformBars(bars);

        // Compute RMS energy for adaptive Voice Activity Detection
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const centered = (timeData[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const now = performance.now();
        const dt = Math.min(100, Math.max(0, now - lastTickRef.current));
        lastTickRef.current = now;
        const elapsedSinceStart = now - listenStartRef.current;

        // First 280ms: calibrate ambient noise floor & ignore mic-button click transients
        if (elapsedSinceStart < 280) {
          noiseFloorRef.current = noiseFloorRef.current * 0.7 + rms * 0.3;
        } else {
          const speechThreshold = Math.min(
            0.045,
            Math.max(0.01, noiseFloorRef.current * 2.2)
          );

          if (rms > speechThreshold) {
            speechActiveMsRef.current += dt;
            silenceStartRef.current = null;
            if (!hasSpokenRef.current && speechActiveMsRef.current >= 120) {
              hasSpokenRef.current = true;
              setSpeechDetected(true);
            }
          } else {
            // Gently adapt noise floor only while still waiting for user to speak
            if (!hasSpokenRef.current) {
              noiseFloorRef.current = noiseFloorRef.current * 0.94 + rms * 0.06;
              speechActiveMsRef.current = Math.max(0, speechActiveMsRef.current - dt * 0.5);
            } else if (autoStopOnSilence) {
              if (silenceStartRef.current === null) {
                silenceStartRef.current = now;
              } else if (now - silenceStartRef.current >= silenceDurationMs) {
                stopListening(false);
                return;
              }
            }
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);

      // 2. MediaRecorder for cloud multimodal audio / Whisper STT
      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };
      recorder.start(150);
      mediaRecorderRef.current = recorder;

      // 3. Optional Chromium Web Speech interim transcript preview (skipped in offline LM Studio / Electron mode)
      const SpeechRecCtor = disableSpeechRecognition
        ? undefined
        : (window as unknown as {
            SpeechRecognition?: new () => SpeechRecognitionLike;
            webkitSpeechRecognition?: new () => SpeechRecognitionLike;
          }).SpeechRecognition ||
          (window as unknown as {
            webkitSpeechRecognition?: new () => SpeechRecognitionLike;
          }).webkitSpeechRecognition;

      if (SpeechRecCtor) {
        try {
          const rec = new SpeechRecCtor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.lang = 'en-GB';
          rec.onresult = (event: SpeechRecognitionEventLike) => {
            let full = '';
            for (let i = 0; i < event.results.length; i++) {
              full += event.results[i][0].transcript;
            }
            transcriptRef.current = full.trim();
            setLiveTranscript(transcriptRef.current);
            if (transcriptRef.current.length > 2) {
              hasSpokenRef.current = true;
            }
          };
          rec.onerror = () => {
            // Non-fatal: MediaRecorder still sends raw audio to Gemini / Whisper
          };
          rec.start();
          recognitionRef.current = rec;
        } catch {
          // Ignore if SpeechRecognition cannot start
        }
      }

      startingRef.current = false;
      setIsListening(true);
    } catch (err) {
      startingRef.current = false;
      cleanupAudioResources();
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access or type a voice command below.'
          : 'No microphone detected on this machine. Use quick voice prompts or type below.';
      setMicError(msg);
    }
  }, [
    autoStopOnSilence,
    cleanupAudioResources,
    disableSpeechRecognition,
    isListening,
    silenceDurationMs,
    stopListening,
  ]);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening(false);
    } else {
      void startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      cleanupAudioResources();
    };
  }, [cleanupAudioResources]);

  return {
    isListening,
    speechDetected,
    liveTranscript,
    waveformBars,
    micError,
    clearMicError: () => setMicError(null),
    startListening,
    stopListening,
    toggleListening,
  };
}
