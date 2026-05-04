// System monitor — polls CLI process lock, adapter status, and module health.

import { readFileSync, existsSync } from 'fs';
import { execSync } from 'child_process';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface AdapterInfo {
  name: string;
  chip?: string;
  host?: string;
  mac?: string;
  status: 'ok' | 'busy' | 'error' | 'offline';
}

export interface ESP32BridgeInfo {
  id: string;
  controlPort: number;
  healthy: boolean;
  /** Latest known per-bridge metrics from `/health.status` (G-C). */
  silenceMs?: number;
  discovered?: number;
  connected?: number;
  packets?: number;
}

export interface SystemStatus {
  modules: Record<string, boolean>;
  ports: Record<string, number | string>;
  adapters: AdapterInfo[];
  timestamp: number;
  esp32_bridges: ESP32BridgeInfo[];
}

const LOCK_FILE = join(tmpdir(), 'neiry-cli.pid');

export class SystemMonitor {
  private intervalId?: ReturnType<typeof setInterval>;
  private status: SystemStatus = {
    modules: {},
    ports: { osc: 7002, websocket: 8081, lsl: 'auto' },
    adapters: [],
    timestamp: Date.now(),
    esp32_bridges: [],
  };
  /** Must match scripts/esp32-multi-bridge-orchestrator.ps1 -FleetPort (default 18888). */
  private fleetControlUrl = process.env.GATEWAY_FLEET_CONTROL_URL ?? 'http://127.0.0.1:18888';
  private running = false;
  onUpdate?: (status: SystemStatus) => void;

  start(intervalMs = 5000): void {
    this.running = true;
    this.poll();
    this.intervalId = setInterval(() => this.poll(), intervalMs);
  }

  stop(): void {
    this.running = false;
    if (this.intervalId) clearInterval(this.intervalId);
  }

  getStatus(): SystemStatus {
    return { ...this.status, timestamp: Date.now() };
  }

  private poll(): void {
    if (!this.running) return;
    try {
      this.status.modules.cli = this.checkCLIProcess();
      this.status.modules.lsl_bridge = this.checkLSLBridge();
      this.status.modules.bandpower_osc = this.checkBandpowerOSC();
      this.status.adapters = this.checkAdapters();
      this.status.esp32_bridges = this.checkESP32Fleet();
      this.status.timestamp = Date.now();
      this.onUpdate?.(this.status);
    } catch (err) {
      console.error('[System] Poll error:', err);
    }
  }

  private checkCLIProcess(): boolean {
    if (!existsSync(LOCK_FILE)) return false;
    try {
      const data = JSON.parse(readFileSync(LOCK_FILE, 'utf-8')) as { pid: number };
      // Check if process still alive (Windows)
      execSync(`tasklist /FI "PID eq ${data.pid}" /FO CSV /NH`, { encoding: 'utf-8' });
      return true;
    } catch {
      return false;
    }
  }

  private checkLSLBridge(): boolean {
    return this.checkProcess('lsl-bridge');
  }

  private checkBandpowerOSC(): boolean {
    return this.checkProcess('lsl-bandpower');
  }

  private checkProcess(name: string): boolean {
    try {
      const out = execSync('tasklist /FO CSV /NH', { encoding: 'utf-8' });
      return out.toLowerCase().includes(name.toLowerCase());
    } catch {
      return false;
    }
  }

  private checkESP32Fleet(): ESP32BridgeInfo[] {
    try {
      const out = execSync(`curl -s ${this.fleetControlUrl}/health`, { encoding: 'utf-8', timeout: 3000 });
      const fleet = JSON.parse(out) as {
        modules?: {
          id: string;
          port: number;
          healthy: boolean;
          status?: {
            discovered?: number;
            connected?: number;
            packets?: number;
            silenceMs?: number;
          };
        }[];
      };
      if (fleet.modules && Array.isArray(fleet.modules)) {
        return fleet.modules.map((m) => ({
          id: m.id,
          controlPort: m.port,
          healthy: m.healthy,
          silenceMs: m.status?.silenceMs,
          discovered: m.status?.discovered,
          connected: m.status?.connected,
          packets: m.status?.packets,
        }));
      }
    } catch {
      // Fleet control not running — check legacy single bridge
      try {
        const raw = execSync('curl -s http://127.0.0.1:18777/health', {
          encoding: 'utf-8',
          timeout: 2000,
        });
        const data = JSON.parse(raw) as {
          status?: {
            discovered?: number;
            connected?: number;
            packets?: number;
            silenceMs?: number;
          };
        };
        return [
          {
            id: 'm1',
            controlPort: 18777,
            healthy: true,
            silenceMs: data.status?.silenceMs,
            discovered: data.status?.discovered,
            connected: data.status?.connected,
            packets: data.status?.packets,
          },
        ];
      } catch {
        return [];
      }
    }
    return [];
  }

  private checkAdapters(): AdapterInfo[] {
    // Read from hotswap status output
    try {
      const out = execSync('python apps/cli/src/tools/hotswap/hotswap.py status', {
        encoding: 'utf-8',
        cwd: REPO_ROOT,
        timeout: 3000,
      });
      const lines = out.split('\n');
      const adapters: AdapterInfo[] = [];
      let inAdaptersSection = false;
      for (const line of lines) {
        if (line.includes('Adapters:')) {
          inAdaptersSection = true;
          continue;
        }
        if (inAdaptersSection && line.trim().startsWith('[[')) {
          // Parse: "[[L]  ] orangepi_hci0 � idle (bonded: none)"
          const match = line.match(/\[\[(.)\]\s*\]\s+(\S+)\s+.*?\b(idle|busy|error|offline)\b/);
          if (match) {
            const platform = match[1] === 'L' ? 'Linux' : match[1] === 'W' ? 'Win' : match[1];
            const name = `${platform}:${match[2]}`;
            const status = match[3] as AdapterInfo['status'];
            adapters.push({ name, status });
          }
        }
        if (inAdaptersSection && line.trim() === '') break;
      }
      return adapters.length > 0 ? adapters : [{ name: 'windows_intel', status: 'ok' }];
    } catch {
      return [{ name: 'windows_intel', status: 'ok' }];
    }
  }
}
