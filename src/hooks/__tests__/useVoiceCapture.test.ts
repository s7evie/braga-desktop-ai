import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useVoiceCapture } from '../useVoiceCapture';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useVoiceCapture', () => {
  it('reports a friendly error when navigator.mediaDevices is unavailable', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: undefined,
    });

    const onUtteranceReady = vi.fn();
    const { result } = renderHook(() =>
      useVoiceCapture({ autoStopOnSilence: false, onUtteranceReady })
    );

    await act(async () => {
      await result.current.startListening();
    });

    expect(result.current.isListening).toBe(false);
    expect(result.current.micError).toContain('Microphone API unavailable');

    act(() => {
      result.current.clearMicError();
    });
    expect(result.current.micError).toBeNull();
  });

  it('reports permission-denied error when getUserMedia rejects with NotAllowedError', async () => {
    const deniedErr = new Error('Permission denied');
    deniedErr.name = 'NotAllowedError';

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(deniedErr),
      },
    });

    const { result } = renderHook(() =>
      useVoiceCapture({ autoStopOnSilence: false, onUtteranceReady: vi.fn() })
    );

    await act(async () => {
      await result.current.startListening();
    });

    expect(result.current.micError).toContain('Microphone permission denied');
    expect(result.current.isListening).toBe(false);
  });

  it('captures live transcript via SpeechRecognition and dispatches utterance on stop', async () => {
    const stopTrackSpy = vi.fn();
    const mockStream = {
      getTracks: () => [{ stop: stopTrackSpy }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
      },
    });

    let audioProcessCb: ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null = null;

    class MockAudioContext {
      sampleRate = 48000;
      state = 'running';
      destination = {};
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn() }));
      createAnalyser = vi.fn(() => ({
        fftSize: 128,
        frequencyBinCount: 64,
        smoothingTimeConstant: 0.76,
        getByteFrequencyData: vi.fn(),
        getByteTimeDomainData: (arr: Uint8Array) => arr.fill(128),
      }));
      createGain = vi.fn(() => ({
        gain: { value: 1 },
        connect: vi.fn(),
      }));
      createScriptProcessor = vi.fn(() => {
        const node = {
          connect: vi.fn(),
          disconnect: vi.fn(),
          set onaudioprocess(cb: typeof audioProcessCb) {
            audioProcessCb = cb;
          },
        };
        return node;
      });
      close = vi.fn().mockResolvedValue(undefined);
    }

    class MockMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      mimeType = 'audio/webm;codecs=opus';
      state: 'inactive' | 'recording' = 'inactive';
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = 'recording';
      }

      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['tiny'], { type: this.mimeType }) });
        this.onstop?.();
      }
    }

    class MockSpeechRecognition {
      static instances: MockSpeechRecognition[] = [];
      continuous = false;
      interimResults = false;
      lang = 'en-US';
      onresult: ((ev: unknown) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
      abort = vi.fn();

      constructor() {
        MockSpeechRecognition.instances.push(this);
      }
    }

    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('MediaRecorder', MockMediaRecorder);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    Object.defineProperty(window, 'webkitSpeechRecognition', {
      configurable: true,
      value: MockSpeechRecognition,
    });

    const onUtteranceReady = vi.fn();
    const { result } = renderHook(() =>
      useVoiceCapture({ autoStopOnSilence: false, onUtteranceReady })
    );

    await act(async () => {
      await result.current.startListening();
    });
    expect(result.current.isListening).toBe(true);

    // Simulate direct PCM audio chunks (0.2s at 48kHz -> 3200 samples at 16kHz WAV)
    act(() => {
      audioProcessCb?.({
        inputBuffer: { getChannelData: () => new Float32Array(9600).fill(0.15) },
      });
    });

    // Simulate interim speech recognition transcript
    act(() => {
      MockSpeechRecognition.instances[0]?.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: 'Compare solar and nuclear costs' } }],
      });
    });
    expect(result.current.liveTranscript).toBe('Compare solar and nuclear costs');

    // Stop listening -> dispatches valid WAV utterance and cleans up mic tracks
    await act(async () => {
      result.current.stopListening(false);
    });

    expect(result.current.isListening).toBe(false);
    expect(stopTrackSpy).toHaveBeenCalledTimes(1);
    expect(onUtteranceReady).toHaveBeenCalledWith(
      expect.objectContaining({
        transcript: 'Compare solar and nuclear costs',
        audioMimeType: 'audio/wav',
      })
    );
    const dispatched = onUtteranceReady.mock.calls[0][0] as { audioBase64?: string };
    expect(dispatched.audioBase64).toBeTruthy();
    const decodedHeader = globalThis.atob(dispatched.audioBase64!).slice(0, 12);
    expect(decodedHeader.slice(0, 4)).toBe('RIFF');
    expect(decodedHeader.slice(8, 12)).toBe('WAVE');
  });

  it('auto-dispatches when speech ends after trailing silence (VAD)', async () => {
    let nowMs = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs);

    const mockStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(mockStream) },
    });

    let currentAmplitude = 128; // 128 = silence, 180 = speech
    let rafCallback: FrameRequestCallback | null = null;
    let audioProcessCb: ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null = null;

    class MockAudioContext {
      sampleRate = 48000;
      state = 'running';
      destination = {};
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn() }));
      createAnalyser = vi.fn(() => ({
        fftSize: 128,
        frequencyBinCount: 64,
        smoothingTimeConstant: 0.76,
        getByteFrequencyData: vi.fn(),
        getByteTimeDomainData: (arr: Uint8Array) => arr.fill(currentAmplitude),
      }));
      createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn() }));
      createScriptProcessor = vi.fn(() => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        set onaudioprocess(cb: typeof audioProcessCb) {
          audioProcessCb = cb;
        },
      }));
      close = vi.fn().mockResolvedValue(undefined);
    }

    class MockMediaRecorder {
      static isTypeSupported = vi.fn(() => true);
      mimeType = 'audio/webm;codecs=opus';
      state: 'inactive' | 'recording' = 'inactive';
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }

    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('MediaRecorder', MockMediaRecorder);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallback = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const onUtteranceReady = vi.fn();
    const { result } = renderHook(() =>
      useVoiceCapture({
        autoStopOnSilence: true,
        silenceDurationMs: 1200,
        onUtteranceReady,
      })
    );

    await act(async () => {
      await result.current.startListening();
    });
    expect(result.current.isListening).toBe(true);

    // 1. Calibration window (0..280ms) with quiet room
    act(() => {
      nowMs = 150;
      rafCallback?.(nowMs);
      nowMs = 300;
      rafCallback?.(nowMs);
    });

    // 2. Stevie speaks (> 120ms of elevated RMS) + PCM samples captured
    act(() => {
      currentAmplitude = 175;
      audioProcessCb?.({
        inputBuffer: { getChannelData: () => new Float32Array(9600).fill(0.2) },
      });
      nowMs = 380;
      rafCallback?.(nowMs);
      nowMs = 460;
      rafCallback?.(nowMs);
    });
    expect(result.current.speechDetected).toBe(true);

    // 3. Stevie stops talking -> trailing silence exceeds 1200ms -> auto-dispatch!
    await act(async () => {
      currentAmplitude = 128;
      nowMs = 500;
      rafCallback?.(nowMs);
      nowMs = 1750;
      rafCallback?.(nowMs);
    });

    expect(result.current.isListening).toBe(false);
    expect(onUtteranceReady).toHaveBeenCalledTimes(1);
    expect(onUtteranceReady).toHaveBeenCalledWith(
      expect.objectContaining({ audioMimeType: 'audio/wav' })
    );
  });
});
