// @vitest-environment node
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  isWhisperServerRunning,
  resolveWhisperPaths,
  stopWhisperServer,
  transcribeWithWhisper,
} from '../localStt';
import { synthesizeWithPiper } from '../localTts';

describe('electron/localStt (offline whisper.cpp)', () => {
  afterAll(() => {
    stopWhisperServer();
  });

  it('resolves the installed whisper-cli, whisper-server, and GGML English model', () => {
    const baseDir = path.resolve(__dirname, '..');
    const paths = resolveWhisperPaths(baseDir);
    expect(paths).not.toBeNull();
    expect(paths?.serverExecutable).toMatch(/whisper-server(\.exe)?$/);
    expect(paths?.model).toMatch(/ggml-(large-v3-turbo(?:-q5_0)?|(?:small|base)\.en)\.bin$/);
  });

  it('transcribes Scottish Alba WAV audio cleanly offline via warm whisper-server', async () => {
    const baseDir = path.resolve(__dirname, '..');
    const tts = await synthesizeWithPiper(
      'Hey Braga, open my webcam please.',
      baseDir,
      1.0
    );
    expect(tts?.audioBase64).toBeTruthy();

    const transcript = await transcribeWithWhisper(tts!.audioBase64, baseDir);
    expect(transcript).toBeTruthy();
    expect(transcript!.toLowerCase()).toContain('webcam');
    expect(isWhisperServerRunning()).toBe(true);

    // Second utterance hits warm GPU VRAM directly
    const start = Date.now();
    const warmTranscript = await transcribeWithWhisper(tts!.audioBase64, baseDir);
    const warmMs = Date.now() - start;
    expect(warmTranscript?.toLowerCase()).toContain('webcam');
    expect(warmMs).toBeLessThan(2000);
  });

  it('returns null on empty audio input', async () => {
    const baseDir = path.resolve(__dirname, '..');
    expect(await transcribeWithWhisper('', baseDir)).toBeNull();
  });
});
