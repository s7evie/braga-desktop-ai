import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface LocalTtsResult {
  audioBase64: string;
  mimeType: 'audio/wav';
}

export interface PiperPaths {
  executable: string;
  model: string;
}

export function resolvePiperPaths(baseDir: string): PiperPaths | null {
  const candidateRoots = [
    path.join(baseDir, '..', 'resources', 'piper'),
    path.join(process.cwd(), 'resources', 'piper'),
    ...(typeof process.resourcesPath === 'string'
      ? [path.join(process.resourcesPath, 'piper')]
      : []),
  ];

  const exeName = process.platform === 'win32' ? 'piper.exe' : 'piper';

  for (const root of candidateRoots) {
    const exeInSubdir = path.join(root, 'piper', exeName);
    const exeDirect = path.join(root, exeName);
    const executable = fs.existsSync(exeInSubdir)
      ? exeInSubdir
      : fs.existsSync(exeDirect)
        ? exeDirect
        : null;

    const model = path.join(root, 'en_GB-alba-medium.onnx');

    if (executable && fs.existsSync(model)) {
      return { executable, model };
    }
  }

  return null;
}

/**
 * Synthesises natural Scottish neural speech locally via Piper (`en_GB-alba-medium`).
 * Returns base64-encoded WAV audio or null if Piper is unavailable.
 */
export async function synthesizeWithPiper(
  text: string,
  baseDir: string,
  speechRate = 1.0
): Promise<LocalTtsResult | null> {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  const paths = resolvePiperPaths(baseDir);
  if (!paths) return null;

  const clampedRate = Math.min(1.5, Math.max(0.75, speechRate || 1.0));
  // Piper's length_scale is inverse of speaking speed (>1 slower, <1 faster)
  const lengthScale = (1 / clampedRate).toFixed(3);
  const outFile = path.join(
    os.tmpdir(),
    `braga-tts-${crypto.randomUUID().slice(0, 8)}.wav`
  );

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: LocalTtsResult | null) => {
      if (settled) return;
      settled = true;
      try {
        if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
      } catch {
        // Ignore temp cleanup failure
      }
      resolve(val);
    };

    try {
      const child = spawn(
        paths.executable,
        [
          '--model',
          paths.model,
          '--length_scale',
          lengthScale,
          '--output_file',
          outFile,
        ],
        {
          cwd: path.dirname(paths.executable),
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'ignore'],
        }
      );

      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore
        }
        finish(null);
      }, 10_000);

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
        void fs.promises
          .readFile(outFile)
          .then((wavBuf) => {
            if (wavBuf.length <= 44) {
              finish(null);
              return;
            }
            finish({
              audioBase64: wavBuf.toString('base64'),
              mimeType: 'audio/wav',
            });
          })
          .catch(() => finish(null));
      });

      // Prevent unhandled EPIPE/EOF crash if piper.exe exits before stdin finishes writing
      child.stdin.on('error', () => {});
      child.stdin.write(`${cleaned}\n`, 'utf-8');
      child.stdin.end();
    } catch {
      finish(null);
    }
  });
}
