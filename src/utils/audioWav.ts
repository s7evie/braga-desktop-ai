/**
 * Encodes mono Float32 PCM samples into a standard 16-bit PCM WAV ArrayBuffer.
 */
export function encodeMonoPcm16Wav(
  samples: Float32Array,
  sampleRate: number
): ArrayBuffer {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

/**
 * Merges mono Float32 PCM chunks captured at `sourceSampleRate` and downsamples
 * them to 16kHz mono Float32Array via linear interpolation.
 */
export function mergeAndDownsamplePcmTo16k(
  chunks: Float32Array[],
  sourceSampleRate: number
): Float32Array {
  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  if (totalLen === 0) return new Float32Array(0);

  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const targetRate = 16000;
  if (sourceSampleRate <= 0 || sourceSampleRate === targetRate) {
    return merged;
  }

  const ratio = sourceSampleRate / targetRate;
  const outLength = Math.max(1, Math.round(totalLen / ratio));
  const output = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(totalLen - 1, idx0 + 1);
    const frac = srcPos - idx0;
    output[i] = merged[idx0] * (1 - frac) + merged[idx1] * frac;
  }

  return output;
}

/**
 * Downsamples an AudioBuffer to 16kHz mono Float32Array using linear interpolation.
 */
export function downsampleToMono16k(audioBuffer: AudioBuffer): Float32Array {
  const targetRate = 16000;
  const channelCount = audioBuffer.numberOfChannels;
  const inputLength = audioBuffer.length;
  const mono = new Float32Array(inputLength);

  for (let ch = 0; ch < channelCount; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < inputLength; i++) {
      mono[i] += data[i] / channelCount;
    }
  }

  if (audioBuffer.sampleRate === targetRate) {
    return mono;
  }

  const ratio = audioBuffer.sampleRate / targetRate;
  const outLength = Math.max(1, Math.round(inputLength / ratio));
  const output = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(inputLength - 1, idx0 + 1);
    const frac = srcPos - idx0;
    output[i] = mono[idx0] * (1 - frac) + mono[idx1] * frac;
  }

  return output;
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return globalThis.btoa(binary);
}

/**
 * Decodes a browser MediaRecorder audio Blob (e.g., audio/webm;codecs=opus) into
 * a universally supported 16kHz mono 16-bit WAV (accepted by both Gemini and OpenAI).
 */
export async function transcodeBlobToWavBase64(
  blob: Blob
): Promise<{ audioBase64: string; audioMimeType: 'audio/wav' } | null> {
  if (typeof AudioContext === 'undefined') return null;
  const decodeCtx = new AudioContext();
  try {
    if (typeof decodeCtx.decodeAudioData !== 'function') {
      return null;
    }
    const rawBuf = await blob.arrayBuffer();
    const decoded = await decodeCtx.decodeAudioData(rawBuf.slice(0));
    const pcm16k = downsampleToMono16k(decoded);
    const wavBuf = encodeMonoPcm16Wav(pcm16k, 16000);
    return {
      audioBase64: arrayBufferToBase64(wavBuf),
      audioMimeType: 'audio/wav',
    };
  } catch {
    return null;
  } finally {
    await decodeCtx.close().catch(() => {});
  }
}
