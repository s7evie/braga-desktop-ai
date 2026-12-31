import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export interface WhisperPaths {
  executable: string;
  serverExecutable?: string;
  model: string;
}

const WHISPER_PROMPT =
  'Braga, hey Braga, Stevie, go back, go back a page, webcam, telemetry, timer, full screen, maximise, single image, select one, show transcription history, BBC iPlayer, iPlayer, Films, Elvis, Amandaland, Strike, The Running Grave, Series 1, Episode 1, Scotland, Scotland page, Edinburgh, Glasgow, UK, World, Business, Politics, Sport, Tynecastle Stadium, Hearts, open, close, confirm, cancel.';

export function buildWhisperPrompt(customVocabulary?: string): string {
  const extra = (customVocabulary || '').trim();
  if (!extra) return WHISPER_PROMPT;
  return `${WHISPER_PROMPT} ${extra}`.slice(0, 600);
}

interface WhisperServerState {
  child: ChildProcess;
  port: number;
  baseDir: string;
  ready: boolean;
}

let serverState: WhisperServerState | null = null;
let serverStartPromise: Promise<WhisperServerState | null> | null = null;
let serverDisabledUntil = 0;

export function resolveWhisperPaths(baseDir: string): WhisperPaths | null {
  const candidateRoots = [
    path.join(baseDir, '..', 'resources', 'whisper'),
    path.join(process.cwd(), 'resources', 'whisper'),
    ...(typeof process.resourcesPath === 'string'
      ? [path.join(process.resourcesPath, 'whisper')]
      : []),
  ];

  const exeName = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const srvName =
    process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server';

  for (const root of candidateRoots) {
    const exeInRelease = path.join(root, 'Release', exeName);
    const exeDirect = path.join(root, exeName);
    const executable = fs.existsSync(exeInRelease)
      ? exeInRelease
      : fs.existsSync(exeDirect)
        ? exeDirect
        : null;

    const srvInRelease = path.join(root, 'Release', srvName);
    const srvDirect = path.join(root, srvName);
    const serverExecutable = fs.existsSync(srvInRelease)
      ? srvInRelease
      : fs.existsSync(srvDirect)
        ? srvDirect
        : undefined;

    // Prefer large-v3-turbo (best accuracy on Scottish/UK accents & proper names on RTX 4090) -> small.en -> base.en
    const turboQ5 = path.join(root, 'ggml-large-v3-turbo-q5_0.bin');
    const turboFull = path.join(root, 'ggml-large-v3-turbo.bin');
    const smallModel = path.join(root, 'ggml-small.en.bin');
    const baseModel = path.join(root, 'ggml-base.en.bin');
    const model = fs.existsSync(turboQ5)
      ? turboQ5
      : fs.existsSync(turboFull)
        ? turboFull
        : fs.existsSync(smallModel)
          ? smallModel
          : fs.existsSync(baseModel)
            ? baseModel
            : null;
    if (executable && model) {
      return { executable, serverExecutable, model };
    }
  }

  return null;
}

function cleanWhisperTranscript(raw: string): string {
  return raw
    .replace(/\[[^\]]*\]/g, ' ') // Strip [BLANK_AUDIO], [MUSIC], etc.
    .replace(/\([^)]*\)/g, ' ') // Strip (silence), (clicking), etc.
    .replace(/\s+/g, ' ')
    .trim();
}

function findFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Failed to allocate loopback port'));
      });
    });
  });
}

async function waitForServerHealth(
  port: number,
  child: ChildProcess,
  timeoutMs = 20_000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.killed) {
      return false;
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(800),
      });
      if (res.ok) return true;
    } catch {
      // Server still initialising CUDA model
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

export function stopWhisperServer(): void {
  const active = serverState;
  serverState = null;
  serverStartPromise = null;
  if (active && active.child.exitCode === null && !active.child.killed) {
    try {
      active.child.kill();
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function isWhisperServerRunning(): boolean {
  return Boolean(
    serverState &&
      serverState.ready &&
      serverState.child.exitCode === null &&
      !serverState.child.killed
  );
}

/**
 * Starts a persistent local whisper-server on 127.0.0.1 so the GGML model stays
 * warm in GPU VRAM (~100ms transcription vs ~650ms cold spawn).
 */
export async function startWhisperServer(baseDir: string): Promise<boolean> {
  const state = await ensureWhisperServer(baseDir);
  return Boolean(state?.ready);
}

async function ensureWhisperServer(
  baseDir: string
): Promise<WhisperServerState | null> {
  if (
    serverState &&
    serverState.ready &&
    serverState.child.exitCode === null &&
    !serverState.child.killed
  ) {
    return serverState;
  }

  if (Date.now() < serverDisabledUntil) {
    return null;
  }

  if (serverStartPromise) {
    return serverStartPromise;
  }

  const paths = resolveWhisperPaths(baseDir);
  if (!paths?.serverExecutable) {
    return null;
  }

  serverStartPromise = (async () => {
    try {
      const port = await findFreeLoopbackPort();
      const threads = String(Math.min(12, Math.max(4, os.cpus().length - 2)));
      const child = spawn(
        paths.serverExecutable!,
        [
          '-m',
          paths.model,
          '-l',
          'en',
          '--host',
          '127.0.0.1',
          '--port',
          String(port),
          '-t',
          threads,
          '-bs',
          '1',
          '-bo',
          '1',
          '-nf',
          '-nt',
          '--prompt',
          WHISPER_PROMPT,
          '--carry-initial-prompt',
        ],
        {
          cwd: path.dirname(paths.serverExecutable!),
          windowsHide: true,
          stdio: 'ignore',
        }
      );

      const state: WhisperServerState = {
        child,
        port,
        baseDir,
        ready: false,
      };

      child.on('exit', () => {
        if (serverState === state) {
          serverState = null;
        }
      });

      const ok = await waitForServerHealth(port, child);
      if (!ok) {
        try {
          child.kill();
        } catch {
          // Ignore
        }
        serverDisabledUntil = Date.now() + 30_000;
        return null;
      }

      state.ready = true;
      serverState = state;
      return state;
    } catch {
      serverDisabledUntil = Date.now() + 30_000;
      return null;
    } finally {
      serverStartPromise = null;
    }
  })();

  return serverStartPromise;
}

process.on('exit', () => {
  stopWhisperServer();
});

async function transcribeViaServer(
  wavBuf: Buffer,
  state: WhisperServerState,
  customVocabulary?: string
): Promise<string | null> {
  const form = new FormData();
  const arrayBuf = wavBuf.buffer.slice(
    wavBuf.byteOffset,
    wavBuf.byteOffset + wavBuf.byteLength
  ) as ArrayBuffer;
  form.append('file', new Blob([arrayBuf], { type: 'audio/wav' }), 'utterance.wav');
  form.append('temperature', '0.0');
  form.append('response_format', 'json');
  form.append('language', 'en');
  form.append('prompt', buildWhisperPrompt(customVocabulary));

  const res = await fetch(`http://127.0.0.1:${state.port}/inference`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(12_000),
  });

  if (!res.ok) {
    throw new Error(`whisper-server HTTP ${res.status}`);
  }

  const data = (await res.json()) as { text?: string };
  const cleaned = cleanWhisperTranscript(data.text || '');
  return cleaned.length > 0 ? cleaned : null;
}

async function transcribeViaCli(
  wavBuf: Buffer,
  paths: WhisperPaths,
  customVocabulary?: string
): Promise<string | null> {
  const wavFile = path.join(
    os.tmpdir(),
    `braga-stt-${crypto.randomUUID().slice(0, 8)}.wav`
  );

  try {
    fs.writeFileSync(wavFile, wavBuf);
  } catch {
    return null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      try {
        if (fs.existsSync(wavFile)) fs.unlinkSync(wavFile);
      } catch {
        // Ignore cleanup failure
      }
      resolve(val);
    };

    try {
      const threads = String(Math.min(12, Math.max(4, os.cpus().length - 2)));
      const child = spawn(
        paths.executable,
        [
          '-m',
          paths.model,
          '-l',
          'en',
          '-f',
          wavFile,
          '-t',
          threads,
          '-bs',
          '1',
          '-bo',
          '1',
          '-nf',
          '-nt',
          '-np',
          '--prompt',
          buildWhisperPrompt(customVocabulary),
        ],
        {
          cwd: path.dirname(paths.executable),
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );

      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf-8');
      });

      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore
        }
        finish(null);
      }, 20_000);

      child.on('error', () => {
        clearTimeout(timer);
        finish(null);
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          finish(null);
          return;
        }
        const cleaned = cleanWhisperTranscript(stdout);
        finish(cleaned.length > 0 ? cleaned : null);
      });
    } catch {
      finish(null);
    }
  });
}

/**
 * Transcribes base64-encoded WAV audio completely offline using local whisper.cpp.
 * Uses a persistent CUDA-warmed whisper-server when available (~100ms), falling
 * back seamlessly to one-shot whisper-cli if needed.
 */
export async function transcribeWithWhisper(
  audioBase64: string,
  baseDir: string,
  customVocabulary?: string
): Promise<string | null> {
  if (!audioBase64) return null;
  const paths = resolveWhisperPaths(baseDir);
  if (!paths) return null;

  let wavBuf: Buffer;
  try {
    wavBuf = Buffer.from(audioBase64, 'base64');
    if (wavBuf.length <= 44) return null;
  } catch {
    return null;
  }

  // Fast path: persistent warm whisper-server (~100ms on RTX 4090 CUDA)
  if (paths.serverExecutable) {
    const state = await ensureWhisperServer(baseDir);
    if (state) {
      try {
        return await transcribeViaServer(wavBuf, state, customVocabulary);
      } catch {
        // Server crashed or timed out; reset and fall back to one-shot CLI
        stopWhisperServer();
      }
    }
  }

  return transcribeViaCli(wavBuf, paths, customVocabulary);
}
