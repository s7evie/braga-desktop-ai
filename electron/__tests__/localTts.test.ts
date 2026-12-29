// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePiperPaths, synthesizeWithPiper } from '../localTts';

describe('electron/localTts (Scottish Alba Piper neural voice)', () => {
  it('resolves the installed Piper binary and Scottish en_GB-alba-medium model', () => {
    const baseDir = path.resolve(__dirname, '..');
    const paths = resolvePiperPaths(baseDir);
    expect(paths).not.toBeNull();
    expect(paths?.model).toContain('en_GB-alba-medium.onnx');
  });

  it('synthesises valid base64 WAV audio locally for UK English text', async () => {
    const baseDir = path.resolve(__dirname, '..');
    const result = await synthesizeWithPiper(
      'Braga online. All systems nominal.',
      baseDir,
      1.0
    );

    expect(result).not.toBeNull();
    expect(result?.mimeType).toBe('audio/wav');
    const buf = Buffer.from(result!.audioBase64, 'base64');
    expect(buf.length).toBeGreaterThan(1000);
    expect(buf.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(buf.subarray(8, 12).toString('ascii')).toBe('WAVE');
  }, 15000);

  it('returns null cleanly on empty text', async () => {
    const baseDir = path.resolve(__dirname, '..');
    expect(await synthesizeWithPiper('   ', baseDir, 1.0)).toBeNull();
  });
});
