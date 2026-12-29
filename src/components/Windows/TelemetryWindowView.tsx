import { Cpu, HardDrive, MemoryStick, Network } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getVoxDesk } from '../../services/voxdeskBridge';
import type {
  SystemTelemetrySnapshot,
  TelemetryPayload,
} from '../../types/assistant';

interface TelemetryWindowViewProps {
  payload: TelemetryPayload;
}

function formatUptime(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
}

export function TelemetryWindowView({ payload }: TelemetryWindowViewProps) {
  const voxdesk = getVoxDesk();
  const [snapshot, setSnapshot] = useState<SystemTelemetrySnapshot | null>(null);
  const [cpuHistory, setCpuHistory] = useState<number[]>([]);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const data = await voxdesk.getTelemetry();
        if (!active) return;
        setSnapshot(data);
        setCpuHistory((prev) => [...prev.slice(-23), data.cpuUsagePercent]);
      } catch {
        // Ignore transient poll errors
      }
    };

    void poll();
    const interval = window.setInterval(
      () => void poll(),
      Math.max(1000, payload.refreshIntervalMs ?? 2000)
    );
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [payload.refreshIntervalMs, voxdesk]);

  if (!snapshot) {
    return (
      <div className="chart-subtitle">Sampling live Windows PC telemetry…</div>
    );
  }

  const sparkPts = cpuHistory
    .map((val, idx) => {
      const x =
        cpuHistory.length <= 1
          ? 240
          : (idx / (cpuHistory.length - 1)) * 240;
      const y = 44 - (Math.min(100, Math.max(0, val)) / 100) * 38;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="telemetry-grid">
      <div className="telemetry-meta-bar">
        <span>HOST: {snapshot.hostname}</span>
        <span>UPTIME: {formatUptime(snapshot.uptimeSec)}</span>
        <span>CORES: {snapshot.cpuCores}</span>
      </div>

      <div className="kpi-strip">
        <div className="kpi-block">
          <div className="kpi-label">
            <Cpu size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
            CPU LOAD
          </div>
          <div className="kpi-value">{snapshot.cpuUsagePercent}%</div>
          <div className="kpi-delta">{snapshot.cpuModel.slice(0, 26)}</div>
        </div>

        <div className="kpi-block">
          <div className="kpi-label">
            <MemoryStick size={11} style={{ marginRight: 4, verticalAlign: -1 }} />
            MEMORY (RAM)
          </div>
          <div className="kpi-value">{snapshot.memUsagePercent}%</div>
          <div className="kpi-delta">
            {snapshot.memUsedGb} / {snapshot.memTotalGb} GB
          </div>
        </div>
      </div>

      <div className="telemetry-card">
        <div className="telemetry-card-title">CPU LOAD TIMELINE</div>
        <svg viewBox="0 0 240 48" style={{ width: '100%', height: 54 }} role="img" aria-label="CPU usage sparkline">
          <line x1="0" y1="44" x2="240" y2="44" stroke="rgba(255,255,255,0.08)" />
          <line x1="0" y1="24" x2="240" y2="24" stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
          {sparkPts && (
            <polyline
              fill="none"
              stroke="#ff2e43"
              strokeWidth="2"
              points={sparkPts}
            />
          )}
        </svg>
      </div>

      {snapshot.gpu && (
        <div className="telemetry-card">
          <div className="telemetry-card-title">
            GPU // {snapshot.gpu.name}
          </div>
          <div className="kpi-strip" style={{ marginBottom: 6 }}>
            <div className="kpi-block">
              <div className="kpi-label">GPU TEMP</div>
              <div className="kpi-value">{snapshot.gpu.tempC}°C</div>
              <div className="kpi-delta">
                Load {snapshot.gpu.utilPercent}%
                {typeof snapshot.gpu.powerW === 'number'
                  ? ` · ${snapshot.gpu.powerW}W`
                  : ''}
              </div>
            </div>
            <div className="kpi-block">
              <div className="kpi-label">VRAM</div>
              <div className="kpi-value">
                {snapshot.gpu.memUsedGb} / {snapshot.gpu.memTotalGb} GB
              </div>
              <div className="kpi-delta">
                {Math.round(
                  (snapshot.gpu.memUsedGb / Math.max(0.1, snapshot.gpu.memTotalGb)) * 100
                )}
                % allocated
              </div>
            </div>
          </div>
        </div>
      )}

      {snapshot.topProcesses && snapshot.topProcesses.length > 0 && (
        <div className="telemetry-card">
          <div className="telemetry-card-title">TOP MEMORY PROCESSES</div>
          <ul className="telemetry-net-list">
            {snapshot.topProcesses.slice(0, 5).map((proc) => (
              <li
                key={proc.name}
                style={{ display: 'flex', justifyContent: 'space-between' }}
              >
                <span>{proc.name}</span>
                <span>
                  {proc.memMb >= 1024
                    ? `${(proc.memMb / 1024).toFixed(1)} GB`
                    : `${proc.memMb} MB`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {snapshot.drives.length > 0 && (
        <div className="telemetry-card">
          <div className="telemetry-card-title">
            <HardDrive size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
            STORAGE DRIVES
          </div>
          <div className="drive-list">
            {snapshot.drives.map((drive) => (
              <div key={drive.name} className="drive-row">
                <div className="drive-row-top">
                  <span>{drive.name}</span>
                  <span>
                    {drive.usedGb} / {drive.totalGb} GB ({drive.usagePercent}%)
                  </span>
                </div>
                <div className="meter-track">
                  <div
                    className="meter-fill"
                    style={{ width: `${Math.min(100, drive.usagePercent)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {snapshot.networkInterfaces.length > 0 && (
        <div className="telemetry-card">
          <div className="telemetry-card-title">
            <Network size={11} style={{ marginRight: 5, verticalAlign: -1 }} />
            ACTIVE NETWORK INTERFACES
          </div>
          <ul className="telemetry-net-list">
            {snapshot.networkInterfaces.slice(0, 4).map((iface) => (
              <li key={iface}>{iface}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
