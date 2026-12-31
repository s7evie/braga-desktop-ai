import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpeechOutput } from '../useSpeechOutput';

class MockSpeechSynthesisUtterance {
  text: string;
  lang = '';
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useSpeechOutput', () => {
  it('plays cloud neural TTS base64 audio when provided and toggles isSpeaking', async () => {
    class MockAudio {
      static instances: MockAudio[] = [];
      src: string;
      play = vi.fn().mockResolvedValue(undefined);
      pause = vi.fn();
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor(src: string) {
        this.src = src;
        MockAudio.instances.push(this);
      }
    }

    vi.stubGlobal('Audio', MockAudio);

    const { result } = renderHook(() => useSpeechOutput());
    expect(result.current.isSpeaking).toBe(false);

    act(() => {
      result.current.speak('All systems online.', {
        enabled: true,
        ttsAudioBase64: 'SUQzAw==',
        ttsMimeType: 'audio/mpeg',
      });
    });

    const createdAudio = MockAudio.instances[0];
    expect(createdAudio?.src).toMatch(/^(?:blob:|data:audio\/mpeg;base64,SUQzAw==)/);
    expect(createdAudio?.play).toHaveBeenCalledTimes(1);
    expect(result.current.isSpeaking).toBe(true);

    act(() => {
      createdAudio?.onended?.();
    });
    expect(result.current.isSpeaking).toBe(false);
  });

  it('falls back to speechSynthesis preferring UK English (en-GB) voices and clamps speech rate', () => {
    const spokenUtterances: MockSpeechSynthesisUtterance[] = [];
    const cancelSpy = vi.fn();
    const usVoice = {
      name: 'Microsoft Zira Desktop',
      lang: 'en-US',
    } as SpeechSynthesisVoice;
    const ukVoice = {
      name: 'Microsoft George - English (United Kingdom)',
      lang: 'en-GB',
    } as SpeechSynthesisVoice;

    vi.stubGlobal('SpeechSynthesisUtterance', MockSpeechSynthesisUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel: cancelSpy,
        getVoices: () => [
          { name: 'French Voice', lang: 'fr-FR' } as SpeechSynthesisVoice,
          usVoice,
          ukVoice,
        ],
        speak: (u: MockSpeechSynthesisUtterance) => {
          spokenUtterances.push(u);
          u.onstart?.();
        },
      },
    });

    const { result } = renderHook(() => useSpeechOutput());

    act(() => {
      result.current.speak('Deploying insight panels.', { enabled: true, rate: 2.5 });
    });

    expect(spokenUtterances).toHaveLength(1);
    expect(spokenUtterances[0].lang).toBe('en-GB');
    expect(spokenUtterances[0].voice).toBe(ukVoice);
    expect(spokenUtterances[0].rate).toBe(1.5); // Clamped max
    expect(result.current.isSpeaking).toBe(true);

    act(() => {
      result.current.stopSpeaking();
    });
    expect(cancelSpy).toHaveBeenCalled();
    expect(result.current.isSpeaking).toBe(false);
  });

  it('does not speak when disabled or text is blank', () => {
    const speakSpy = vi.fn();
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        cancel: vi.fn(),
        getVoices: () => [],
        speak: speakSpy,
      },
    });

    const { result } = renderHook(() => useSpeechOutput());
    act(() => {
      result.current.speak('Muted text', { enabled: false });
      result.current.speak('   ', { enabled: true });
    });

    expect(speakSpy).not.toHaveBeenCalled();
    expect(result.current.isSpeaking).toBe(false);
  });
});
