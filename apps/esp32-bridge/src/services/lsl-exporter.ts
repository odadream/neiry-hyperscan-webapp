import { spawn, type ChildProcess } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { Logger } from '../logger.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface LSLOutletConfig {
  deviceId: string;
  deviceName: string;
  channels: string[];
  sampleRate: number;
  serial?: string;
  moduleId?: string;
}

export class LSLExporter {
  private readonly logger = new Logger('lsl-exporter');
  private pythonProcess: ChildProcess | null = null;
  private configs = new Map<string, LSLOutletConfig>();
  private isReady = false;
  private readyCallbacks: (() => void)[] = [];

  constructor() {
    this.startPythonBridge();
  }

  private startPythonBridge(): void {
    const possiblePaths = [
      join(__dirname, '..', '..', '..', 'cli', 'src', 'legacy', 'lsl-bridge.py'),
      join(process.cwd(), 'apps', 'cli', 'src', 'legacy', 'lsl-bridge.py'),
      join(process.cwd(), '..', 'cli', 'src', 'legacy', 'lsl-bridge.py'),
    ];

    let scriptPath = possiblePaths[0];
    for (const p of possiblePaths) {
      if (existsSync(p)) {
        scriptPath = p;
        break;
      }
    }

    this.pythonProcess = spawn('python', [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.pythonProcess.stderr?.on('data', (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg.includes('Ready')) {
        this.isReady = true;
        this.readyCallbacks.forEach((cb) => cb());
        this.readyCallbacks = [];
      }
      this.logger.info(`[LSL Bridge] ${msg}`);
    });

    // Drain stdout to prevent pipe buffer fill-up causing Python to block.
    this.pythonProcess.stdout?.on('data', (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg) {
        this.logger.debug(`[LSL Bridge stdout] ${msg}`);
      }
    });

    this.pythonProcess.on('error', (err) => {
      this.logger.error('Failed to start LSL bridge', { message: err.message });
    });

    this.pythonProcess.on('exit', (code) => {
      this.logger.warn(`LSL bridge exited with code ${code}`);
      this.isReady = false;
      this.pythonProcess = null;
    });
  }

  private waitForReady(): Promise<void> {
    if (this.isReady) return Promise.resolve();
    return new Promise((resolve) => {
      this.readyCallbacks.push(resolve);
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
        module_id: config.moduleId,
      });
      this.configs.set(config.deviceId, config);
      this.logger.info(`Registered LSL outlet: ${config.deviceName}`);
      return true;
    } catch (e) {
      this.logger.error(`Failed to create outlet for ${config.deviceId}`, { error: String(e) });
      return false;
    }
  }

  pushSample(deviceId: string, samples: Record<string, number>, timestamp?: number): void {
    const config = this.configs.get(deviceId);
    if (!config || !this.isReady) return;
    this.sendCommand({
      cmd: 'push',
      device_id: deviceId,
      samples,
      timestamp,
    });
  }

  pushBatch(deviceId: string, samplesBatch: Record<string, number>[]): void {
    const config = this.configs.get(deviceId);
    if (!config || !this.isReady || samplesBatch.length === 0) return;
    this.sendCommand({
      cmd: 'push_batch',
      device_id: deviceId,
      samples_batch: samplesBatch,
    });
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
