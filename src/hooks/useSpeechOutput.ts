import { useCallback, useEffect, useRef, useState } from 'react';

export function useSpeechOutput() {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const utteranceIdRef = useRef(0);

  const revokeObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      try {
        URL.revokeObjectURL(objectUrlRef.current);
      } catch {
        // Ignore
      }
      objectUrlRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    utteranceIdRef.current += 1;
    if (audioElRef.current) {
      const prev = audioElRef.current;
      // Detach handlers BEFORE clearing src so queued MEDIA_ERR_SRC_NOT_SUPPORTED cannot clobber the next utterance
      prev.onended = null;
      prev.onerror = null;
      try {
        prev.pause();
        prev.removeAttribute('src');
        prev.load();
      } catch {
        // Ignore
      }
      audioElRef.current = null;
    }
    revokeObjectUrl();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
    setIsSpeaking(false);
  }, [revokeObjectUrl]);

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

      const myId = utteranceIdRef.current;
      const done = () => {
        if (utteranceIdRef.current === myId) {
          revokeObjectUrl();
          setIsSpeaking(false);
        }
      };

      // 1. Prefer high-quality neural audio returned by local Piper / Cloud TTS when present
      if (options?.ttsAudioBase64) {
        try {
          const mime = options.ttsMimeType || 'audio/mpeg';
          let src = `data:${mime};base64,${options.ttsAudioBase64}`;
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof atob === 'function') {
            const binary = atob(options.ttsAudioBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
            const blobUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
            objectUrlRef.current = blobUrl;
            src = blobUrl;
          }
          const audio = new Audio(src);
          audioElRef.current = audio;
          setIsSpeaking(true);
          audio.onended = done;
          audio.onerror = done;
          void audio.play().catch(done);
          return;
        } catch {
          revokeObjectUrl();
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

          // Flip speaking state synchronously to avoid unpausing wake-word mic during SAPI startup latency
          setIsSpeaking(true);
          utterance.onstart = () => {
            if (utteranceIdRef.current === myId) setIsSpeaking(true);
          };
          utterance.onend = done;
          utterance.onerror = done;
          window.speechSynthesis.speak(utterance);
        } catch {
          done();
        }
      }
    },
    [revokeObjectUrl, stopSpeaking]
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
