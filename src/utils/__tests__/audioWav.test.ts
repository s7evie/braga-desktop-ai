import { describe, expect, it } from 'vitest';
import {
  downsampleToMono16k,
  encodeMonoPcm16Wav,
  mergeAndDownsamplePcmTo16k,
} from '../audioWav';

describe('audioWav utilities', () => {
  it('encodes Float32 PCM samples into a valid 16-bit mono RIFF/WAVE buffer', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
    const wav = encodeMonoPcm16Wav(samples, 16000);
    const bytes = new Uint8Array(wav);
    const view = new DataView(wav);

    expect(bytes.length).toBe(44 + samples.length * 2);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000); // 16kHz
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
  });

  it('downsamples stereo 48kHz AudioBuffer to 16kHz mono', () => {
    const left = new Float32Array(480).fill(0.4);
    const right = new Float32Array(480).fill(0.2);
    const fakeBuffer = {
      sampleRate: 48000,
      numberOfChannels: 2,
      length: 480,
      getChannelData: (ch: number) => (ch === 0 ? left : right),
    } as unknown as AudioBuffer;

    const mono16k = downsampleToMono16k(fakeBuffer);
    expect(mono16k.length).toBe(160);
    expect(mono16k[0]).toBeCloseTo(0.3, 4);
  });

  it('merges multiple 48kHz PCM chunks and downsamples cleanly to 16kHz', () => {
    const c1 = new Float32Array(2400).fill(0.25);
    const c2 = new Float32Array(2400).fill(-0.25);
    const res = mergeAndDownsamplePcmTo16k([c1, c2], 48000);
    expect(res.length).toBe(1600);
    expect(res[0]).toBeCloseTo(0.25, 4);
    expect(res[res.length - 1]).toBeCloseTo(-0.25, 4);
  });
});
