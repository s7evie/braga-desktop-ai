import { useCallback, useEffect, useRef, useState } from 'react';

export interface CapturedUtterance {
  transcript: string;
  audioBase64?: string;
  audioMimeType?: string;
}

interface UseVoiceCaptureOptions {
  autoStopOnSilence?: boolean;
  silenceDurationMs?: number;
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
  silenceDurationMs = 1350,
  onUtteranceReady,
}: UseVoiceCaptureOptions) {
  const [isListening, setIsListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [waveformBars, setWaveformBars] = useState<number[]>(IDLE_BARS);
  const [micError, setMicError] = useState<string | null>(null);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const transcriptRef = useRef('');
  const hasSpokenRef = useRef(false);
  const silenceStartRef = useRef<number | null>(null);
  const stoppingRef = useRef(false);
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
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const finalTranscript = transcriptRef.current.trim();
        cleanupAudioResources();

        let audioBase64: string | undefined;
        if (blob.size > 400) {
          try {
            audioBase64 = await blobToBase64(blob);
          } catch {
            audioBase64 = undefined;
          }
        }

        setLiveTranscript('');
        transcriptRef.current = '';
        stoppingRef.current = false;

        if (finalTranscript || audioBase64) {
          onUtteranceRef.current({
            transcript: finalTranscript,
            audioBase64,
            audioMimeType: mime,
          });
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
    if (isListening || stoppingRef.current) return;
    setMicError(null);
    setLiveTranscript('');
    transcriptRef.current = '';
    chunksRef.current = [];
    hasSpokenRef.current = false;
    silenceStartRef.current = null;

    if (!navigator.mediaDevices?.getUserMedia) {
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
      mediaStreamRef.current = stream;

      // 1. Web Audio API frequency & RMS analyser for live waveform + VAD
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.76;
      source.connect(analyser);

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

        // Compute RMS energy for Voice Activity Detection
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const centered = (timeData[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / timeData.length);

        if (rms > 0.032) {
          hasSpokenRef.current = true;
          silenceStartRef.current = null;
        } else if (autoStopOnSilence && hasSpokenRef.current) {
          if (silenceStartRef.current === null) {
            silenceStartRef.current = performance.now();
          } else if (performance.now() - silenceStartRef.current >= silenceDurationMs) {
            stopListening(false);
            return;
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

      // 3. Optional Chromium Web Speech interim transcript preview
      const SpeechRecCtor =
        (window as unknown as {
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
          rec.lang = 'en-US';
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

      setIsListening(true);
    } catch (err) {
      cleanupAudioResources();
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access or type a voice command below.'
          : 'No microphone detected on this machine. Use quick voice prompts or type below.';
      setMicError(msg);
    }
  }, [autoStopOnSilence, cleanupAudioResources, isListening, silenceDurationMs, stopListening]);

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
    liveTranscript,
    waveformBars,
    micError,
    clearMicError: () => setMicError(null),
    startListening,
    stopListening,
    toggleListening,
  };
}
