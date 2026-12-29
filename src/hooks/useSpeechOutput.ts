import { useCallback, useEffect, useRef, useState } from 'react';

export function useSpeechOutput() {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.src = '';
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    (
      text: string,
      options?: {
        enabled?: boolean;
        rate?: number;
        ttsAudioBase64?: string;
        ttsMimeType?: string;
      }
    ) => {
      stopSpeaking();
      if (options?.enabled === false || !text.trim()) {
        return;
      }

      // 1. Prefer high-quality neural audio returned by Cloud TTS when present
      if (options?.ttsAudioBase64) {
        try {
          const mime = options.ttsMimeType || 'audio/mpeg';
          const audio = new Audio(`data:${mime};base64,${options.ttsAudioBase64}`);
          audioElRef.current = audio;
          setIsSpeaking(true);
          audio.onended = () => setIsSpeaking(false);
          audio.onerror = () => setIsSpeaking(false);
          void audio.play().catch(() => setIsSpeaking(false));
          return;
        } catch {
          // Fall back to system speechSynthesis
        }
      }

      // 2. Fallback to OS / Windows SAPI / Chromium UK English voices
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = 'en-GB';
          utterance.rate = Math.min(1.5, Math.max(0.75, options?.rate ?? 1.0));

          const voices = window.speechSynthesis.getVoices();
          const preferred =
            voices.find(
              (v) =>
                /Fiona|Alba|Scottish|Ryan|Sonia|Libby|Thomas|George|Hazel|Susan/i.test(
                  v.name
                ) && /en[-_]GB/i.test(v.lang)
            ) ||
            voices.find(
              (v) =>
                /Google UK English|Natural/i.test(v.name) &&
                /en[-_]GB/i.test(v.lang)
            ) ||
            voices.find((v) => /en[-_]GB/i.test(v.lang)) ||
            voices.find((v) => /Natural|Ryan|Sonia|Libby/i.test(v.name) && v.lang.startsWith('en')) ||
            voices.find((v) => v.lang.startsWith('en'));

          if (preferred) {
            utterance.voice = preferred;
          }

          utterance.onstart = () => setIsSpeaking(true);
          utterance.onend = () => setIsSpeaking(false);
          utterance.onerror = () => setIsSpeaking(false);
          window.speechSynthesis.speak(utterance);
        } catch {
          setIsSpeaking(false);
        }
      }
    },
    [stopSpeaking]
  );

  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, [stopSpeaking]);

  return {
    isSpeaking,
    speak,
    stopSpeaking,
  };
}
