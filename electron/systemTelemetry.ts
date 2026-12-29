import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { SystemTelemetrySnapshot } from '../src/types/assistant';

interface CpuTimesSnapshot {
  idle: number;
  total: number;
}

let prevCpuSnapshot: CpuTimesSnapshot | null = null;
let cachedGpu: { ts: number; data: SystemTelemetrySnapshot['gpu'] } | null = null;
let cachedProcs: {
  ts: number;
  data: SystemTelemetrySnapshot['topProcesses'];
} | null = null;

function queryNvidiaGpu(): SystemTelemetrySnapshot['gpu'] {
  const now = Date.now();
  if (cachedGpu && now - cachedGpu.ts < 3000) {
    return cachedGpu.data;
  }
  try {
    const raw = execFileSync(
      'nvidia-smi',
      [
        '--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 1500, windowsHide: true, encoding: 'utf-8' }
    ).trim();
    const firstLine = raw.split(/\r?\n/)[0] || '';
    const parts = firstLine.split(',').map((s) => s.trim());
    if (parts.length >= 5) {
      const tempC = Number(parts[1]);
      const utilPercent = Number(parts[2]);
      const memUsedMb = Number(parts[3]);
      const memTotalMb = Number(parts[4]);
      const powerW = parts[5] ? Math.round(Number(parts[5])) : undefined;
      if (Number.isFinite(tempC) && Number.isFinite(memTotalMb) && memTotalMb > 0) {
        const data: SystemTelemetrySnapshot['gpu'] = {
          name: parts[0],
          tempC: Math.round(tempC),
          utilPercent: Math.round(Number.isFinite(utilPercent) ? utilPercent : 0),
          memUsedGb: Math.round((memUsedMb / 1024) * 10) / 10,
          memTotalGb: Math.round((memTotalMb / 1024) * 10) / 10,
          ...(powerW && Number.isFinite(powerW) ? { powerW } : {}),
        };
        cachedGpu = { ts: now, data };
        return data;
      }
    }
  } catch {
    // Non-NVIDIA machine or nvidia-smi unavailable
  }
  cachedGpu = { ts: now, data: undefined };
  return undefined;
}

function queryTopProcesses(): SystemTelemetrySnapshot['topProcesses'] {
  const now = Date.now();
  if (cachedProcs && now - cachedProcs.ts < 5000) {
    return cachedProcs.data;
  }
  if (process.platform !== 'win32') return undefined;
  try {
    const raw = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-Process | Group-Object ProcessName | ForEach-Object { [PSCustomObject]@{ name = $_.Name; memMb = [math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB)) } } | Sort-Object memMb -Descending | Select-Object -First 6 | ConvertTo-Json -Compress',
      ],
      { timeout: 2200, windowsHide: true, encoding: 'utf-8' }
    ).trim();
    if (raw) {
      const parsed = JSON.parse(raw) as
        | Array<{ name: string; memMb: number }>
        | { name: string; memMb: number };
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const cleaned = list
        .filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.memMb))
        .slice(0, 6);
      cachedProcs = { ts: now, data: cleaned };
      return cleaned;
    }
  } catch {
    // Ignore transient PowerShell failure
  }
  cachedProcs = { ts: now, data: undefined };
  return undefined;
}

function readCpuTotals(): CpuTimesSnapshot {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.irq +
      cpu.times.idle;
  }
  return { idle, total };
}

function sampleCpuPercent(): number {
  const curr = readCpuTotals();
  if (!prevCpuSnapshot) {
    prevCpuSnapshot = curr;
    // Initial estimate from loadavg or instant idle ratio
    const busyRatio =
      curr.total > 0 ? Math.max(0, Math.min(1, 1 - curr.idle / curr.total)) : 0;
    return Math.round(busyRatio * 100);
  }

  const idleDelta = curr.idle - prevCpuSnapshot.idle;
  const totalDelta = curr.total - prevCpuSnapshot.total;
  prevCpuSnapshot = curr;

  if (totalDelta <= 0) return 0;
  const usage = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.max(0, Math.min(100, Math.round(usage)));
}

function readDrives(): SystemTelemetrySnapshot['drives'] {
  const drives: SystemTelemetrySnapshot['drives'] = [];
  const candidates =
    process.platform === 'win32'
      ? ['C:\\', 'D:\\', 'E:\\', 'F:\\']
      : ['/'];

  for (const root of candidates) {
    try {
      if (!fs.existsSync(root)) continue;
      const stats = fs.statfsSync(root);
      const totalBytes = Number(stats.blocks) * Number(stats.bsize);
      const freeBytes = Number(stats.bfree) * Number(stats.bsize);
      if (!totalBytes || totalBytes <= 0) continue;
      const usedBytes = Math.max(0, totalBytes - freeBytes);
      const totalGb = Math.round((totalBytes / 1024 ** 3) * 10) / 10;
      const usedGb = Math.round((usedBytes / 1024 ** 3) * 10) / 10;
      const usagePercent = Math.round((usedBytes / totalBytes) * 100);
      drives.push({
        name: root.replace(/\\$/, ''),
        usedGb,
        totalGb,
        usagePercent,
      });
    } catch {
      // Skip inaccessible mount or empty optical drive
    }
  }
  return drives;
}

function readNetworkInterfaces(): string[] {
  const nets = os.networkInterfaces();
  const active: string[] = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        active.push(`${name}: ${addr.address}`);
      }
    }
  }
  return active;
}

export function collectSystemTelemetry(): SystemTelemetrySnapshot {
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);

  return {
    timestamp: Date.now(),
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
    cpuCores: cpus.length,
    cpuUsagePercent: sampleCpuPercent(),
    memUsedGb: Math.round((usedMem / 1024 ** 3) * 10) / 10,
    memTotalGb: Math.round((totalMem / 1024 ** 3) * 10) / 10,
    memUsagePercent:
      totalMem > 0 ? Math.round((usedMem / totalMem) * 100) : 0,
    uptimeSec: Math.floor(os.uptime()),
    drives: readDrives(),
    gpu: queryNvidiaGpu(),
    topProcesses: queryTopProcesses(),
    networkInterfaces: readNetworkInterfaces(),
  };
}
