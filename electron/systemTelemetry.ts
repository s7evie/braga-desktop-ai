import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import type { SystemTelemetrySnapshot } from '../src/types/assistant';

interface CpuTimesSnapshot {
  idle: number;
  total: number;
}

let prevCpuSnapshot: CpuTimesSnapshot | null = null;
let cachedGpu: { ts: number; data: SystemTelemetrySnapshot['gpu'] } | null = null;
let gpuInFlight = false;
let cachedProcs: {
  ts: number;
  data: SystemTelemetrySnapshot['topProcesses'];
} | null = null;
let procsInFlight = false;

function refreshNvidiaGpuAsync(): void {
  if (gpuInFlight) return;
  gpuInFlight = true;
  execFile(
    'nvidia-smi',
    [
      '--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw',
      '--format=csv,noheader,nounits',
    ],
    { timeout: 1500, windowsHide: true, encoding: 'utf-8' },
    (err, stdout) => {
      gpuInFlight = false;
      const now = Date.now();
      if (err || !stdout) {
        cachedGpu = { ts: now, data: cachedGpu?.data };
        return;
      }
      const firstLine = stdout.trim().split(/\r?\n/)[0] || '';
      const parts = firstLine.split(',').map((s) => s.trim());
      if (parts.length >= 5) {
        const tempC = Number(parts[1]);
        const utilPercent = Number(parts[2]);
        const memUsedMb = Number(parts[3]);
        const memTotalMb = Number(parts[4]);
        const powerW = parts[5] ? Math.round(Number(parts[5])) : undefined;
        if (Number.isFinite(tempC) && Number.isFinite(memTotalMb) && memTotalMb > 0) {
          cachedGpu = {
            ts: now,
            data: {
              name: parts[0],
              tempC: Math.round(tempC),
              utilPercent: Math.round(Number.isFinite(utilPercent) ? utilPercent : 0),
              memUsedGb: Math.round((memUsedMb / 1024) * 10) / 10,
              memTotalGb: Math.round((memTotalMb / 1024) * 10) / 10,
              ...(powerW && Number.isFinite(powerW) ? { powerW } : {}),
            },
          };
          return;
        }
      }
      cachedGpu = { ts: now, data: cachedGpu?.data };
    }
  );
}

function queryNvidiaGpu(): SystemTelemetrySnapshot['gpu'] {
  if (!cachedGpu || Date.now() - cachedGpu.ts >= 3000) {
    refreshNvidiaGpuAsync();
  }
  return cachedGpu?.data;
}

function refreshTopProcessesAsync(): void {
  if (procsInFlight || process.platform !== 'win32') return;
  procsInFlight = true;
  // Use lightweight native tasklist (~25ms) instead of cold PowerShell Get-Process (~600ms)
  execFile(
    'tasklist.exe',
    ['/FO', 'CSV', '/NH'],
    { timeout: 2000, windowsHide: true, encoding: 'utf-8' },
    (err, stdout) => {
      procsInFlight = false;
      const now = Date.now();
      if (err || !stdout) {
        cachedProcs = { ts: now, data: cachedProcs?.data };
        return;
      }
      const totals = new Map<string, number>();
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        // Format: "Image Name","PID","Session Name","Session#","Mem Usage"
        const cols = line.match(/"([^"]*)"/g);
        if (!cols || cols.length < 5) continue;
        const name = cols[0].slice(1, -1).replace(/\.exe$/i, '').trim();
        const memRaw = cols[4].slice(1, -1).replace(/[^\d]/g, '');
        const memKb = Number(memRaw);
        if (!name || !Number.isFinite(memKb)) continue;
        totals.set(name, (totals.get(name) || 0) + memKb);
      }
      const cleaned = Array.from(totals.entries())
        .map(([name, memKb]) => ({ name, memMb: Math.round(memKb / 1024) }))
        .sort((a, b) => b.memMb - a.memMb)
        .slice(0, 6);
      cachedProcs = { ts: now, data: cleaned };
    }
  );
}

function queryTopProcesses(): SystemTelemetrySnapshot['topProcesses'] {
  if (process.platform !== 'win32') return undefined;
  if (!cachedProcs || Date.now() - cachedProcs.ts >= 5000) {
    refreshTopProcessesAsync();
  }
  return cachedProcs?.data;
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
