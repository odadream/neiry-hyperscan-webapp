import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '../logger.js';

export interface AutoRunnerOptions {
  firmwareDir: string;
  bridgeDir: string;
  serialPort: string;
  runMonitor: boolean;
}

export class AutoRunner {
  private readonly logger = new Logger('auto-runner');
  private monitorProc: ChildProcessWithoutNullStreams | null = null;

  constructor(private readonly options: AutoRunnerOptions) {}

  async flashAndStartMonitor(): Promise<void> {
    await mkdir(join(this.options.bridgeDir, '..', '..', 'var', 'logs', 'esp32-bridge'), {
      recursive: true,
    });

    await this.runCommand('idf.py build', this.options.firmwareDir);
    await this.runCommand(`idf.py -p ${this.options.serialPort} flash`, this.options.firmwareDir);
    if (!this.options.runMonitor) return;

    this.logger.warn('idf monitor enabled: it will exclusively occupy serial port');
    this.monitorProc = spawn(
      'idf.py',
      ['-p', this.options.serialPort, 'monitor'],
      {
        cwd: this.options.firmwareDir,
        shell: true,
      },
    );
    this.monitorProc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.logger.info('monitor', { text: text.trim() });
    });
    this.monitorProc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.logger.warn('monitor-err', { text: text.trim() });
    });
  }

  stop(): void {
    if (!this.monitorProc) return;
    this.monitorProc.kill('SIGINT');
    this.monitorProc = null;
  }

  private async runCommand(command: string, cwd: string): Promise<void> {
    this.logger.info('exec', { command, cwd });
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(command, {
        cwd,
        shell: true,
        stdio: 'inherit',
      });
      proc.on('exit', (code) => {
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(`Command failed (${code}): ${command}`));
      });
      proc.on('error', reject);
    });
  }
}
