// LSL inlet via Python subprocess (pylsl) — reads JSON lines from stdout.

import { spawn, type ChildProcess } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { Downsampler, type EEGSample } from './downsampler.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_PATH = join(__dirname, '..', 'src', 'lsl-bridge.py');

/** Minimum milliseconds before restarting a stream that crashed. */
const RESTART_BACKOFF_MS = 10_000;

export interface LSLStreamMeta {
  source_id: string;
  name: string;
  channels: string[];
}

export type EEGSampleCallback = (deviceId: string, sample: EEGSample) => void;

interface StreamEntry {
  meta: LSLStreamMeta;
  proc: ChildProcess;
  downsampler: Downsampler;
}

export class LSLInletManager {
  private streams = new Map<string, StreamEntry>();
  private lastExit = new Map<string, number>(); // deviceId -> timestamp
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
      this.killStream(s.proc);
    }
    this.streams.clear();
    this.lastExit.clear();
    if (this.discoverProc) {
      this.safeKill(this.discoverProc);
    }
  }

  private safeKill(proc: ChildProcess): void {
    if (!proc.killed && proc.exitCode === null) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
  }

  private killStream(proc: ChildProcess): void {
    if (!proc.killed && proc.exitCode === null) {
      try {
        proc.kill();
        // Force-kill fallback after 5s (Windows may ignore graceful signals)
        setTimeout(() => {
          if (!proc.killed && proc.exitCode === null) {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
          }
        }, 5000);
      } catch {
        // ignore
      }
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

      const onData = (chunk: Buffer) => {
        stdout += chunk.toString();
      };

      const onClose = () => {
        try {
          const lines = stdout.trim().split('\n').filter(Boolean);
          const result = lines
            .map((l) => JSON.parse(l))
            .find((m) => m.type === 'discover');
          if (result?.streams) {
            this.handleDiscovery(
              result.streams as Array<{
                source_id: string;
                name: string;
                channel_count: number;
              }>,
            );
          }
        } catch (err) {
          console.error('[LSL] Discovery parse error:', err);
        }
        proc.stdout?.off('data', onData);
        proc.off('close', onClose);
        resolve();
      };

      proc.stdout?.on('data', onData);
      proc.on('close', onClose);
    });
  }

  private handleDiscovery(
    found: Array<{ source_id: string; name: string; channel_count: number }>,
  ): void {
    const activeIds = new Set<string>();
    const now = Date.now();

    for (const info of found) {
      const deviceId = this.normalizeDeviceId(info.source_id);
      activeIds.add(deviceId);

      if (this.streams.has(deviceId)) continue;

      // Backoff: don't restart too quickly after a crash
      const lastExit = this.lastExit.get(deviceId);
      if (lastExit && now - lastExit < RESTART_BACKOFF_MS) {
        continue;
      }

      this.lastExit.delete(deviceId);
      this.startStream(deviceId, info);
    }

    // Remove stale
    for (const [id, s] of this.streams) {
      if (!activeIds.has(id)) {
        this.killStream(s.proc);
        this.streams.delete(id);
        this.lastExit.delete(id);
      }
    }
  }

  private startStream(
    deviceId: string,
    info: { source_id: string; name: string },
  ): void {
    const proc = spawn('python', [BRIDGE_PATH, 'stream', JSON.stringify(info)], {
      cwd: process.cwd(),
    });

    const streamData: StreamEntry = {
      meta: { source_id: info.source_id, name: info.name, channels: [] as string[] },
      proc,
      downsampler: new Downsampler(250, 50),
    };
    this.streams.set(deviceId, streamData);

    const onData = (chunk: Buffer) => {
      const lines = chunk.toString().split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const msg = JSON.parse(line) as {
            type: string;
            source_id: string;
            timestamp: number;
            data: Record<string, number>;
            channels?: string[];
          };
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
    };

    const onStderr = (chunk: Buffer) => {
      console.error(`[LSL ${deviceId}]`, chunk.toString().trim());
    };

    const onError = (err: Error) => {
      console.error(`[LSL ${deviceId}] Spawn error:`, err.message);
      cleanup();
      this.streams.delete(deviceId);
      this.lastExit.set(deviceId, Date.now());
    };

    const onExit = (code: number | null, signal: string | null) => {
      const reason = signal ? `signal ${signal}` : `code ${code}`;
      console.log(`[LSL ${deviceId}] Stream exited with ${reason}`);
      cleanup();
      this.streams.delete(deviceId);
      this.lastExit.set(deviceId, Date.now());
    };

    const cleanup = () => {
      proc.stdout?.off('data', onData);
      proc.stderr?.off('data', onStderr);
      proc.off('error', onError);
      proc.off('exit', onExit);
    };

    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onStderr);
    proc.on('error', onError);
    proc.on('exit', onExit);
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
