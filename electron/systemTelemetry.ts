import fs from 'node:fs';
import os from 'node:os';
import type { SystemTelemetrySnapshot } from '../src/types/assistant';

interface CpuTimesSnapshot {
  idle: number;
  total: number;
}

let prevCpuSnapshot: CpuTimesSnapshot | null = null;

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
    networkInterfaces: readNetworkInterfaces(),
  };
}
