import { shell } from 'electron';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import type { SystemCommandSpec } from '../src/types/assistant';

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

/**
 * Executes a strictly allowlisted local desktop action after user confirmation.
 */
export async function executeSafeSystemCommand(
  spec: SystemCommandSpec
): Promise<SystemCommandResult> {
  const target = (spec.target || '').trim();

  if (spec.command === 'open_url') {
    const safeUrl = isSafeHttpUrl(target);
    if (!safeUrl) {
      return { ok: false, message: `Blocked unsafe URL: ${target}` };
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
    const repeat = key === 'volume_up' || key === 'volume_down' ? 4 : 1;
    const ok = await sendWindowsVirtualKey(media.vk, repeat);
    return {
      ok,
      message: ok ? media.label : `Could not send media command "${target}"`,
    };
  }

  return { ok: false, message: `Unknown system command: ${String(spec.command)}` };
}
