// LSL inlet via Python subprocess (pylsl) — reads JSON lines from stdout.

import { spawn, type ChildProcess } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { Downsampler, type EEGSample } from './downsampler.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_PATH = join(__dirname, '..', 'src', 'lsl-bridge.py');

export interface LSLStreamMeta {
  source_id: string;
  name: string;
  channels: string[];
}

export type EEGSampleCallback = (deviceId: string, sample: EEGSample) => void;

export class LSLInletManager {
  private streams = new Map<string, { meta: LSLStreamMeta; proc: ChildProcess; downsampler: Downsampler }>();
  private running = false;
  private intervalId?: ReturnType<typeof setInterval>;
  private discoverProc?: ChildProcess;

  constructor(private onSample: EEGSampleCallback) {}

  async start(): Promise<void> {
    this.running = true;
    this.intervalId = setInterval(() => this.discover(), 3000);
    await this.discover();
  }

  stop(): void {
    this.running = false;
    if (this.intervalId) clearInterval(this.intervalId);
    for (const s of this.streams.values()) {
      s.proc.kill('SIGTERM');
    }
    this.streams.clear();
    if (this.discoverProc) {
      this.discoverProc.kill('SIGTERM');
    }
  }

  private async discover(): Promise<void> {
    if (!this.running) return;
    return new Promise((resolve) => {
      const proc = spawn('python', [BRIDGE_PATH, 'discover'], {
        cwd: process.cwd(),
      });
      this.discoverProc = proc;
      let stdout = '';
      proc.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
      proc.on('close', () => {
        try {
          const lines = stdout.trim().split('\n').filter(Boolean);
          const result = lines.map((l) => JSON.parse(l)).find((m) => m.type === 'discover');
          if (result?.streams) {
            this.handleDiscovery(result.streams as Array<{ source_id: string; name: string; channel_count: number }>);
          }
        } catch (err) {
          console.error('[LSL] Discovery parse error:', err);
        }
        resolve();
      });
    });
  }

  private handleDiscovery(found: Array<{ source_id: string; name: string; channel_count: number }>): void {
    const activeIds = new Set<string>();
    for (const info of found) {
      const deviceId = this.normalizeDeviceId(info.source_id);
      activeIds.add(deviceId);
      if (this.streams.has(deviceId)) continue;
      this.startStream(deviceId, info);
    }
    // Remove stale
    for (const [id, s] of this.streams) {
      if (!activeIds.has(id)) {
        s.proc.kill('SIGTERM');
        this.streams.delete(id);
      }
    }
  }

  private startStream(deviceId: string, info: { source_id: string; name: string }): void {
    const proc = spawn('python', [BRIDGE_PATH, 'stream', JSON.stringify(info)], {
      cwd: process.cwd(),
    });

    const streamData = {
      meta: { source_id: info.source_id, name: info.name, channels: [] as string[] },
      proc,
      downsampler: new Downsampler(250, 50),
    };
    this.streams.set(deviceId, streamData);

    proc.stdout?.on('data', (chunk: Buffer) => {
      const lines = chunk.toString().split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const msg = JSON.parse(line) as { type: string; source_id: string; timestamp: number; data: Record<string, number>; channels?: string[] };
          if (msg.type === 'stream.meta' && msg.channels) {
            streamData.meta.channels = msg.channels;
          } else if (msg.type === 'sample') {
            const sample: EEGSample = {
              timestamp: msg.timestamp,
              channels: msg.data,
            };
            const downsampled = streamData.downsampler.push(sample);
            if (downsampled) {
              this.onSample(deviceId, downsampled);
            }
          }
        } catch {
          // ignore parse errors
        }
      }
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      console.error(`[LSL ${deviceId}]`, chunk.toString().trim());
    });

    proc.on('exit', (code) => {
      console.log(`[LSL ${deviceId}] Stream exited with code ${code}`);
      this.streams.delete(deviceId);
    });
  }

  private normalizeDeviceId(sourceId: string): string {
    const id = sourceId.toLowerCase().trim();
    if (/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(id)) return id;
    return id;
  }

  getStreamIds(): string[] {
    return Array.from(this.streams.keys());
  }
}
