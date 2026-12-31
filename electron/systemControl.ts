import { clipboard, desktopCapturer, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InsightWindowRecord, SystemCommandSpec } from '../src/types/assistant';

export interface SystemCommandResult {
  ok: boolean;
  message: string;
}

interface AllowedAppEntry {
  label: string;
  executable: string;
  args?: string[];
  shellStart?: boolean;
  closeProcesses?: string[];
}

const ALLOWED_WINDOWS_APPS: Record<string, AllowedAppEntry> = {
  browser: {
    label: 'Desktop Browser',
    executable: 'msedge',
    shellStart: true,
    closeProcesses: ['chrome.exe', 'msedge.exe', 'brave.exe', 'firefox.exe'],
  },
  chrome: {
    label: 'Google Chrome',
    executable: 'chrome',
    shellStart: true,
    closeProcesses: ['chrome.exe'],
  },
  edge: {
    label: 'Microsoft Edge',
    executable: 'msedge',
    shellStart: true,
    closeProcesses: ['msedge.exe'],
  },
  notepad: {
    label: 'Notepad',
    executable: 'notepad.exe',
    closeProcesses: ['Notepad.exe', 'notepad.exe'],
  },
  calculator: {
    label: 'Calculator',
    executable: 'calc.exe',
    closeProcesses: ['CalculatorApp.exe', 'Calculator.exe', 'calc.exe'],
  },
  explorer: { label: 'File Explorer', executable: 'explorer.exe' },
  terminal: {
    label: 'Windows Terminal',
    executable: 'wt.exe',
    shellStart: true,
    closeProcesses: ['WindowsTerminal.exe'],
  },
  powershell: {
    label: 'PowerShell',
    executable: 'powershell.exe',
    shellStart: true,
    closeProcesses: ['powershell.exe'],
  },
  vscode: {
    label: 'VS Code',
    executable: 'code',
    shellStart: true,
    closeProcesses: ['Code.exe'],
  },
  spotify: {
    label: 'Spotify',
    executable: 'spotify:',
    shellStart: true,
    closeProcesses: ['Spotify.exe'],
  },
  settings: {
    label: 'Windows Settings',
    executable: 'ms-settings:',
    shellStart: true,
    closeProcesses: ['SystemSettings.exe'],
  },
  taskmgr: {
    label: 'Task Manager',
    executable: 'taskmgr.exe',
    closeProcesses: ['Taskmgr.exe'],
  },
};

const MEDIA_VK_MAP: Record<string, { vk: number; label: string }> = {
  browser_back: { vk: 0xa6, label: 'Navigated back in desktop browser' },
  browser_forward: { vk: 0xa7, label: 'Navigated forward in desktop browser' },
  video_fullscreen: { vk: 0x46, label: 'Toggled video full-screen mode' },
  volume_mute: { vk: 0xad, label: 'Toggled system mute' },
  volume_down: { vk: 0xae, label: 'Decreased system volume' },
  volume_up: { vk: 0xaf, label: 'Increased system volume' },
  next_track: { vk: 0xb0, label: 'Skipped to next media track' },
  prev_track: { vk: 0xb1, label: 'Returned to previous media track' },
  play_pause: { vk: 0xb3, label: 'Toggled media play/pause' },
};

function resolveAllowedFolder(target: string): string | null {
  const home = os.homedir();
  switch (target.toLowerCase().trim()) {
    case 'downloads':
      return path.join(home, 'Downloads');
    case 'documents':
      return path.join(home, 'Documents');
    case 'desktop':
      return path.join(home, 'Desktop');
    case 'pictures':
      return path.join(home, 'Pictures');
    case 'music':
      return path.join(home, 'Music');
    case 'videos':
      return path.join(home, 'Videos');
    case 'home':
      return home;
    default:
      return null;
  }
}

export function isSafeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sendWindowsVirtualKey(vkCode: number, repeat = 1): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  const psScript = [
    '$sig = \'[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, int dwFlags, int dwExtraInfo);\';',
    '$k = Add-Type -MemberDefinition $sig -Name BragaKeys -Namespace Win32 -PassThru;',
    `for ($i = 0; $i -lt ${repeat}; $i++) { $k::keybd_event(${vkCode}, 0, 0, 0); $k::keybd_event(${vkCode}, 0, 2, 0); }`,
  ].join(' ');

  return new Promise((resolve) => {
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        windowsHide: true,
        stdio: 'ignore',
      });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

function closeWindowsProcess(imageName: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const child = spawn('taskkill.exe', ['/IM', imageName, '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

function focusWindowsProcess(
  imageNames: string[],
  maximize: boolean
): Promise<boolean> {
  if (process.platform !== 'win32' || imageNames.length === 0) {
    return Promise.resolve(false);
  }
  const baseNames = imageNames
    .map((n) => n.replace(/\.exe$/i, '').replace(/[^a-zA-Z0-9._-]/g, ''))
    .filter(Boolean);
  if (baseNames.length === 0) return Promise.resolve(false);

  const nameList = baseNames.map((n) => `'${n}'`).join(',');
  const showCmd = maximize ? 3 : 9; // SW_MAXIMIZE = 3, SW_RESTORE = 9
  const psScript = [
    '$sig = \'[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);\';',
    '$w = Add-Type -MemberDefinition $sig -Name BragaWinFocus -Namespace Win32 -PassThru;',
    `$p = Get-Process -Name ${nameList} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1;`,
    'if (-not $p) { exit 1 }',
    `$w::ShowWindowAsync($p.MainWindowHandle, ${showCmd}) | Out-Null;`,
    '$w::BringWindowToTop($p.MainWindowHandle) | Out-Null;',
    '$w::SetForegroundWindow($p.MainWindowHandle) | Out-Null;',
    'exit 0',
  ].join(' ');

  return new Promise((resolve) => {
    try {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          windowsHide: true,
          stdio: 'ignore',
        }
      );
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

export interface FoundFileEntry {
  name: string;
  fullPath: string;
  sizeKb: number;
  modifiedAt: number;
}

/**
 * Safely searches an allowlisted user folder (Downloads, Documents, Desktop, Pictures, Music, Videos)
 * for files matching an optional extension (e.g. ".pdf") or keyword, newest first.
 */
export function findFilesInAllowedFolder(
  folderKey: string,
  opts?: { ext?: string; query?: string; limit?: number }
): FoundFileEntry[] {
  const dir = resolveAllowedFolder(folderKey);
  if (!dir || !fs.existsSync(dir)) return [];

  const extFilter = opts?.ext
    ? opts.ext.toLowerCase().startsWith('.')
      ? opts.ext.toLowerCase()
      : `.${opts.ext.toLowerCase()}`
    : '';
  const queryTerms = (opts?.query || '')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const limit = opts?.limit ?? 8;

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const matched: FoundFileEntry[] = [];
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const lower = ent.name.toLowerCase();
      if (extFilter && !lower.endsWith(extFilter)) continue;
      if (queryTerms.length > 0 && !queryTerms.every((t) => lower.includes(t))) continue;
      const fullPath = path.join(dir, ent.name);
      try {
        const st = fs.statSync(fullPath);
        matched.push({
          name: ent.name,
          fullPath,
          sizeKb: Math.max(1, Math.round(st.size / 1024)),
          modifiedAt: st.mtimeMs,
        });
      } catch {
        // Skip unreadable entry
      }
    }
    return matched.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, limit);
  } catch {
    return [];
  }
}

/**
 * Exports an active Notes, Code, or Research insight window cleanly to Desktop or Documents.
 */
export function exportWindowToDisk(
  record: InsightWindowRecord,
  folderKey = 'desktop'
): SystemCommandResult {
  const dir = resolveAllowedFolder(folderKey) || resolveAllowedFolder('desktop');
  if (!dir) {
    return { ok: false, message: `Folder "${folderKey}" is not in the safe allowlist.` };
  }
  const safeBase = (record.title || record.type)
    .replace(/[^a-zA-Z0-9 _-]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 48) || `braga-${record.type}`;
  const stamp = new Date().toISOString().slice(0, 10);

  let ext = 'md';
  let content = '';
  if (record.payload.kind === 'notes') {
    const lines = [
      `# ${record.title}`,
      '',
      record.payload.summary ? `${record.payload.summary}\n` : '',
      ...record.payload.items.map(
        (item) => `- [${item.checked ? 'x' : ' '}] ${item.text}`
      ),
      record.payload.markdownBody ? `\n${record.payload.markdownBody}` : '',
    ];
    content = lines.filter((l) => l !== undefined).join('\n').trim() + '\n';
  } else if (record.payload.kind === 'code') {
    const lang = (record.payload.language || '').toLowerCase();
    ext =
      lang === 'python'
        ? 'py'
        : lang === 'typescript'
          ? 'ts'
          : lang === 'javascript'
            ? 'js'
            : lang === 'sql'
              ? 'sql'
              : lang === 'bash' || lang === 'sh'
                ? 'sh'
                : 'txt';
    content = `${record.payload.code}\n`;
  } else if (record.payload.kind === 'research') {
    const lines = [
      `# ${record.title}`,
      '',
      record.payload.executiveSummary,
      '',
      ...(record.payload.sections || []).flatMap((s) => [
        `## ${s.heading}`,
        s.body,
        ...(s.bullets || []).map((b) => `- ${b}`),
        '',
      ]),
    ];
    content = lines.join('\n').trim() + '\n';
  } else {
    return {
      ok: false,
      message: `Cannot export a "${record.type}" window to a text file.`,
    };
  }

  try {
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${safeBase}-${stamp}.${ext}`);
    fs.writeFileSync(filePath, content, 'utf-8');
    return {
      ok: true,
      message: `Saved "${path.basename(filePath)}" to your ${folderKey} folder`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `Failed to export file: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function readClipboardSafe(): string {
  try {
    return clipboard.readText().trim();
  } catch {
    return '';
  }
}

/**
 * Navigates the active tab of an already-open desktop browser (Chrome or Edge) in place
 * using Ctrl+L -> Ctrl+V -> Enter (preserving the user's clipboard) so Braga doesn't spam new tabs.
 */
async function navigateInActiveBrowserTab(url: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  let prevClip = '';
  try {
    prevClip = clipboard.readText();
    clipboard.writeText(url);
  } catch {
    return false;
  }

  const psScript = [
    '$sig = \'[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);\';',
    '$w = Add-Type -MemberDefinition $sig -Name BragaBrowserNav -Namespace Win32 -PassThru;',
    '$p = Get-Process -Name "chrome","msedge" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1;',
    'if (-not $p) { exit 1 }',
    '$w::ShowWindowAsync($p.MainWindowHandle, 9) | Out-Null;',
    '$w::BringWindowToTop($p.MainWindowHandle) | Out-Null;',
    '$w::SetForegroundWindow($p.MainWindowHandle) | Out-Null;',
    'Start-Sleep -Milliseconds 110;',
    '$ws = New-Object -ComObject WScript.Shell;',
    '$ws.SendKeys("^l");',
    'Start-Sleep -Milliseconds 80;',
    '$ws.SendKeys("^v");',
    'Start-Sleep -Milliseconds 80;',
    '$ws.SendKeys("{ENTER}");',
    'exit 0',
  ].join(' ');

  const ok = await new Promise<boolean>((resolve) => {
    try {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          windowsHide: true,
          stdio: 'ignore',
        }
      );
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });

  // Restore Stevie's original clipboard shortly after Paste completes
  setTimeout(() => {
    try {
      if (clipboard.readText() === url) {
        clipboard.writeText(prevClip);
      }
    } catch {
      // Ignore clipboard restore errors
    }
  }, 450);

  return ok;
}

/**
 * Executes a strictly allowlisted local desktop action.
 */
export async function executeSafeSystemCommand(
  spec: SystemCommandSpec,
  openWindows: InsightWindowRecord[] = [],
  opts?: { reuseBrowserTab?: boolean }
): Promise<SystemCommandResult> {
  const target = (spec.target || '').trim();

  if (spec.command === 'lock_pc') {
    if (process.platform !== 'win32') {
      return { ok: false, message: 'Workstation lock is only supported on Windows.' };
    }
    try {
      const child = spawn('rundll32.exe', ['user32.dll,LockWorkStation'], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
      child.unref();
      return { ok: true, message: 'Locked your computer' };
    } catch (err) {
      return {
        ok: false,
        message: `Could not lock workstation: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (spec.command === 'spotify_search') {
    const query = target.replace(/^spotify:search:/i, '').trim();
    if (!query) {
      return { ok: false, message: 'No Spotify search query provided.' };
    }
    try {
      await shell.openExternal(`spotify:search:${encodeURIComponent(query)}`);
      void focusWindowsProcess(['Spotify.exe'], false);
      return { ok: true, message: `Opened Spotify search for "${query}"` };
    } catch (err) {
      return {
        ok: false,
        message: `Could not open Spotify search: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (spec.command === 'save_screenshot') {
    const picturesDir = resolveAllowedFolder(target || 'pictures') || resolveAllowedFolder('pictures');
    if (!picturesDir) {
      return { ok: false, message: 'Pictures folder unavailable.' };
    }
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1920, height: 1080 },
      });
      const primary = sources[0];
      if (!primary || primary.thumbnail.isEmpty()) {
        return { ok: false, message: 'Could not capture the desktop screen.' };
      }
      fs.mkdirSync(picturesDir, { recursive: true });
      const stamp = new Date()
        .toISOString()
        .replace(/[:.]/g, '-')
        .slice(0, 19);
      const filePath = path.join(picturesDir, `Braga-Screenshot-${stamp}.png`);
      fs.writeFileSync(filePath, primary.thumbnail.toPNG());
      return {
        ok: true,
        message: `Saved screenshot "${path.basename(filePath)}" to your Pictures folder`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `Failed to save screenshot: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (spec.command === 'export_window') {
    const folder = target || 'desktop';
    const exportable = [...openWindows]
      .reverse()
      .find((w) => w.type === 'notes' || w.type === 'code' || w.type === 'research');
    if (!exportable) {
      return {
        ok: false,
        message: 'There is no open Notes, Code, or Research window to save.',
      };
    }
    return exportWindowToDisk(exportable, folder);
  }

  if (spec.command === 'find_files') {
    // Target format: "folder|ext|query" (e.g. "downloads|.pdf|")
    const [folderRaw, extRaw, queryRaw] = target.split('|');
    const folder = (folderRaw || 'downloads').trim();
    const matches = findFilesInAllowedFolder(folder, {
      ext: extRaw?.trim() || undefined,
      query: queryRaw?.trim() || undefined,
      limit: 5,
    });
    if (matches.length === 0) {
      return {
        ok: false,
        message: `No matching ${extRaw ? `${extRaw} ` : ''}files found in ${folder}.`,
      };
    }
    const latest = matches[0];
    return {
      ok: true,
      message: `Latest match in ${folder}: ${latest.name} (${latest.sizeKb} KB). Found ${matches.length} file${matches.length === 1 ? '' : 's'}.`,
    };
  }

  if (spec.command === 'read_clipboard') {
    const clip = readClipboardSafe();
    return clip
      ? { ok: true, message: clip.slice(0, 600) }
      : { ok: false, message: 'Your clipboard is currently empty.' };
  }

  if (spec.command === 'open_url') {
    const safeUrl = isSafeHttpUrl(target);
    if (!safeUrl) {
      return { ok: false, message: `Blocked unsafe URL: ${target}` };
    }
    if (opts?.reuseBrowserTab) {
      const reused = await navigateInActiveBrowserTab(safeUrl);
      if (reused) {
        return { ok: true, message: `Navigated active browser tab to ${safeUrl}` };
      }
    }
    await shell.openExternal(safeUrl);
    return { ok: true, message: `Opened ${safeUrl} in default browser` };
  }

  if (spec.command === 'open_folder') {
    const folderPath = resolveAllowedFolder(target);
    if (!folderPath) {
      return {
        ok: false,
        message: `Folder "${target}" is not in the safe allowlist (Downloads, Documents, Desktop, Pictures, Home).`,
      };
    }
    const err = await shell.openPath(folderPath);
    if (err) {
      return { ok: false, message: `Could not open ${target}: ${err}` };
    }
    return { ok: true, message: `Opened ${target} folder` };
  }

  if (spec.command === 'focus_app' || spec.command === 'maximize_app') {
    const key = target.toLowerCase().replace(/\s+/g, '');
    const appEntry = ALLOWED_WINDOWS_APPS[key];
    if (!appEntry || !appEntry.closeProcesses?.length) {
      return {
        ok: false,
        message: `Application "${target}" is not in the safe window-control allowlist.`,
      };
    }
    const wantMax = spec.command === 'maximize_app';
    const focused = await focusWindowsProcess(appEntry.closeProcesses, wantMax);
    if (focused) {
      return {
        ok: true,
        message: wantMax
          ? `Maximised ${appEntry.label} and brought it to the front`
          : `Brought ${appEntry.label} to the front`,
      };
    }
    return {
      ok: false,
      message: `${appEntry.label} does not appear to have an open window.`,
    };
  }

  if (spec.command === 'close_app') {
    const key = target.toLowerCase().replace(/\s+/g, '');
    const appEntry = ALLOWED_WINDOWS_APPS[key];
    if (!appEntry || !appEntry.closeProcesses?.length) {
      return {
        ok: false,
        message: `Closing "${target}" is not permitted in the safe app allowlist.`,
      };
    }
    let closedAny = false;
    for (const proc of appEntry.closeProcesses) {
      const ok = await closeWindowsProcess(proc);
      if (ok) closedAny = true;
    }
    return closedAny
      ? { ok: true, message: `Closed ${appEntry.label}` }
      : { ok: false, message: `${appEntry.label} does not appear to be running.` };
  }

  if (spec.command === 'launch_app') {
    const key = target.toLowerCase().replace(/\s+/g, '');
    const appEntry = ALLOWED_WINDOWS_APPS[key];
    if (!appEntry) {
      return {
        ok: false,
        message: `Application "${target}" is not in the safe launcher allowlist.`,
      };
    }
    try {
      if (appEntry.executable.endsWith(':')) {
        await shell.openExternal(appEntry.executable);
      } else if (appEntry.shellStart) {
        const child = spawn('cmd.exe', ['/c', 'start', '""', appEntry.executable], {
          detached: true,
          windowsHide: true,
          stdio: 'ignore',
        });
        child.unref();
      } else {
        const child = spawn(appEntry.executable, appEntry.args || [], {
          detached: true,
          windowsHide: false,
          stdio: 'ignore',
        });
        child.unref();
      }
      return { ok: true, message: `Launched ${appEntry.label}` };
    } catch (err) {
      return {
        ok: false,
        message: `Failed to launch ${appEntry.label}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (spec.command === 'media_control') {
    const key = target.toLowerCase().replace(/[\s-]+/g, '_');
    const media = MEDIA_VK_MAP[key];
    if (!media) {
      return { ok: false, message: `Unsupported media control: "${target}"` };
    }
    if (
      key === 'browser_back' ||
      key === 'browser_forward' ||
      key === 'video_fullscreen'
    ) {
      await focusWindowsProcess(['msedge.exe', 'chrome.exe', 'brave.exe', 'firefox.exe'], false);
    }
    const repeat = key === 'volume_up' || key === 'volume_down' ? 4 : 1;
    const ok = await sendWindowsVirtualKey(media.vk, repeat);
    return {
      ok,
      message: ok ? media.label : `Could not send media command "${target}"`,
    };
  }

  return { ok: false, message: `Unknown system command: ${String(spec.command)}` };
}
