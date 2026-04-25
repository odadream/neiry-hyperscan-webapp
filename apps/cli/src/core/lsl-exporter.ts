// LSL (Lab Streaming Layer) EEG Exporter via Python Bridge
// Streams EEG data from multiple Neiry devices to LSL using pylsl

import { spawn, ChildProcess } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import type { EEGPoint } from 'neiry-ble-core';

export interface LSLOutletConfig {
  deviceId: string;
  deviceName: string;
  channels: string[];
  sampleRate: number;
  sourceId?: string;
  serial?: string;
}

export class LSLExporter {
  private pythonProcess: ChildProcess | null = null;
  private configs = new Map<string, LSLOutletConfig>();
  private isReady = false;
  private readyCallbacks: (() => void)[] = [];

  constructor() {
    this.startPythonBridge();
  }

  private startPythonBridge(): void {
    // Try multiple possible paths for lsl-bridge-with-dsp.py (or fallback to lsl-bridge.py)
    const possiblePaths = [
      join(process.cwd(), 'src', 'lsl-bridge-with-dsp.py'),
      join(process.cwd(), 'apps', 'cli', 'src', 'lsl-bridge-with-dsp.py'),
      join(dirname(fileURLToPath(import.meta.url)), 'lsl-bridge-with-dsp.py'),
      join(process.cwd(), 'src', 'lsl-bridge.py'),
      join(process.cwd(), 'apps', 'cli', 'src', 'lsl-bridge.py'),
      join(dirname(fileURLToPath(import.meta.url)), 'lsl-bridge.py'),
    ];
    
    let scriptPath = possiblePaths[0];
    for (const p of possiblePaths) {
      if (existsSync(p)) {
        scriptPath = p;
        break;
      }
    }
    
    const isDSP = scriptPath.includes('with-dsp');
    
    this.pythonProcess = spawn('python', [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.pythonProcess.stderr?.on('data', (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg.includes('Ready')) {
        this.isReady = true;
        this.readyCallbacks.forEach(cb => cb());
        this.readyCallbacks = [];
      }
      console.log(`[LSL Bridge] ${msg}`);
    });

    this.pythonProcess.stdout?.on('data', (data: Buffer) => {
      // Python bridge doesn't write to stdout normally
    });

    this.pythonProcess.on('error', (err) => {
      console.error('[LSL Bridge] Failed to start:', err.message);
    });

    this.pythonProcess.on('exit', (code) => {
      console.log(`[LSL Bridge] Exited with code ${code}`);
      this.isReady = false;
      this.pythonProcess = null;
    });
  }

  private waitForReady(): Promise<void> {
    if (this.isReady) return Promise.resolve();
    return new Promise((resolve) => {
      this.readyCallbacks.push(resolve);
      // Timeout after 5 seconds
      setTimeout(() => resolve(), 5000);
    });
  }

  private sendCommand(cmd: Record<string, unknown>): void {
    if (!this.pythonProcess?.stdin?.writable) return;
    const line = JSON.stringify(cmd) + '\n';
    this.pythonProcess.stdin.write(line);
  }

  async createOutlet(config: LSLOutletConfig): Promise<boolean> {
    await this.waitForReady();
    
    try {
      this.sendCommand({
        cmd: 'create',
        device_id: config.deviceId,
        device_name: config.deviceName,
        channels: config.channels,
        sample_rate: config.sampleRate,
        serial: config.serial,
      });
      
      this.configs.set(config.deviceId, config);
      console.log(`[LSL] Registered: ${config.deviceName} (${config.channels.length}ch @ ${config.sampleRate}Hz)`);
      return true;
    } catch (e) {
      console.error(`[LSL] Failed to create outlet for ${config.deviceId}:`, e);
      return false;
    }
  }

  pushSample(deviceId: string, points: EEGPoint[]): void {
    const config = this.configs.get(deviceId);
    if (!config || !this.isReady) return;

    // Group by timestamp and send each unique timestamp as one sample
    const samplesByTime = new Map<number, Record<string, number>>();
    
    for (const pt of points) {
      if (!samplesByTime.has(pt.timestamp)) {
        const sample: Record<string, number> = {};
        for (const ch of config.channels) {
          sample[ch] = 0;
        }
        samplesByTime.set(pt.timestamp, sample);
      }
      samplesByTime.get(pt.timestamp)![pt.channel] = pt.value;
    }

    for (const [timestamp, samples] of samplesByTime) {
      this.sendCommand({
        cmd: 'push',
        device_id: deviceId,
        samples,
        timestamp,
      });
    }
  }

  destroyOutlet(deviceId: string): void {
    this.sendCommand({
      cmd: 'destroy',
      device_id: deviceId,
    });
    this.configs.delete(deviceId);
  }

  destroyAll(): void {
    for (const deviceId of this.configs.keys()) {
      this.destroyOutlet(deviceId);
    }
    
    if (this.pythonProcess?.stdin?.writable) {
      this.sendCommand({ cmd: 'exit' });
      this.pythonProcess.stdin.end();
    }
    
    setTimeout(() => {
      this.pythonProcess?.kill();
      this.pythonProcess = null;
    }, 500);
  }
}
