import { renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWakeWord } from '../useWakeWord';

describe('useWakeWord', () => {
  const stopTrack = vi.fn();
  const closeAudioCtx = vi.fn(async () => {});
  let audioProcessHandler: ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void) | null = null;
  let mockFreqBins = new Uint8Array(256);

  beforeEach(() => {
    vi.clearAllMocks();
    audioProcessHandler = null;
    mockFreqBins = new Uint8Array(256);

    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => fakeStream),
      },
    });

    class FakeAudioContext {
      state = 'running';
      sampleRate = 16000;
      destination = {};
      resume = vi.fn(async () => {});
      close = closeAudioCtx;
      createMediaStreamSource = () => ({ connect: vi.fn() });
      createAnalyser = () => ({
        fftSize: 512,
        frequencyBinCount: 256,
        smoothingTimeConstant: 0.4,
        connect: vi.fn(),
        getByteFrequencyData: (arr: Uint8Array) => {
          arr.set(mockFreqBins.subarray(0, arr.length));
        },
      });
      createScriptProcessor = () => ({
        connect: vi.fn(),
        disconnect: vi.fn(),
        set onaudioprocess(fn: typeof audioProcessHandler) {
          audioProcessHandler = fn;
        },
      });
      createGain = () => ({
        gain: { value: 1 },
        connect: vi.fn(),
      });
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps wakeLevel at 0 in room silence and cleans up mic tracks on unmount', async () => {
    const onWakeUtterance = vi.fn();
    const { result, unmount } = renderHook(() =>
      useWakeWord({
        enabled: true,
        paused: false,
        onWakeUtterance,
      })
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.wakeState).toBe('ready');
    const quiet = new Float32Array(1024).fill(0.0005);
    act(() => {
      audioProcessHandler?.({ inputBuffer: { getChannelData: () => quiet } });
    });

    expect(result.current.wakeLevel).toBe(0);
    expect(onWakeUtterance).not.toHaveBeenCalled();

    unmount();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(closeAudioCtx).toHaveBeenCalledTimes(1);
  });

  it('does not trigger barge-in on loud non-speech low-frequency thump', async () => {
    const onBargeIn = vi.fn();
    const onWakeUtterance = vi.fn();
    renderHook(() =>
      useWakeWord({
        enabled: true,
        paused: false,
        bargeInMode: true,
        onBargeIn,
        onWakeUtterance,
      })
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Warm up noise floor with quiet frames
    const quiet = new Float32Array(1024).fill(0.001);
    act(() => {
      for (let i = 0; i < 6; i++) {
        audioProcessHandler?.({ inputBuffer: { getChannelData: () => quiet } });
      }
    });

    // Energy concentrated strictly below 300 Hz (bin 1–3) simulating desk thump
    mockFreqBins.fill(0);
    mockFreqBins[1] = 250;
    mockFreqBins[2] = 240;
    const thump = new Float32Array(1024);
    for (let i = 0; i < thump.length; i++) {
      thump[i] = Math.sin((i / 1024) * Math.PI * 12) * 0.08;
    }

    act(() => {
      for (let i = 0; i < 6; i++) {
        audioProcessHandler?.({ inputBuffer: { getChannelData: () => thump } });
      }
    });

    expect(onBargeIn).not.toHaveBeenCalled();
  });
});
