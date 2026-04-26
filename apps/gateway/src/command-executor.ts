// Executes dashboard commands by spawning or signaling CLI processes.

import { spawn, execSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

const PID_FILE = join(tmpdir(), 'neiry-cli.pid');
const CLI_ROOT = 'D:\\YandexDisk\\_ODA2\\Software\\LAB Neiry\\neiry-hyperscan-webapp\\apps\\cli';
const TSX_CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');

export interface CommandResult {
  success: boolean;
  message: string;
}

interface PendingCommand {
  resolve: (result: CommandResult) => void;
  timeout: ReturnType<typeof setTimeout>;
}

export class CommandExecutor {
  private cliProc?: ReturnType<typeof spawn>;
  private pendingCommands = new Map<string, PendingCommand>();

  async execute(action: string, deviceId?: string): Promise<CommandResult> {
    switch (action) {
      case 'start_all':
        return this.startCLI();
      case 'stop_all':
        return this.stopCLI();
      case 'scan':
        return this.scanRestart();
      case 'release':
        return this.releaseDevices();
      case 'pair_mode':
        return { success: false, message: 'Pair mode requires manual hotswap CLI. Use: python hotswap/hotswap.py pair --device <MAC>' };
      case 'connect':
      case 'disconnect':
      case 'start':
      case 'stop':
        if (!deviceId) {
          return { success: false, message: `${action} requires deviceId` };
        }
        return this.sendDeviceCommand(action, deviceId);
      default:
        return { success: false, message: `Unknown command: ${action}` };
    }
  }

  private getCLIPid(): number | null {
    if (!existsSync(PID_FILE)) return null;
    try {
      const data = JSON.parse(readFileSync(PID_FILE, 'utf-8')) as { pid: number };
      try {
        process.kill(data.pid, 0);
        return data.pid;
      } catch {
        return null;
      }
    } catch {
      return null;
    }
  }

  private startCLI(): CommandResult {
    const existingPid = this.getCLIPid();
    if (existingPid) {
      return { success: false, message: `CLI already running (PID ${existingPid})` };
    }

    console.log('[Command] Starting CLI: node tsx/cli.mjs src/core/index.ts --auto --max-devices 4 --duration 999999');
    this.cliProc = spawn(process.execPath, [TSX_CLI, 'src/core/index.ts', '--auto', '--max-devices', '4', '--duration', '999999'], {
      cwd: CLI_ROOT,
      detached: false,
      windowsHide: false,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });

    this.cliProc.on('message', (msg: unknown) => {
      if (msg && typeof msg === 'object') {
        const m = msg as { type?: string; id?: string; success?: boolean; message?: string };
        if (m.type === 'ack' && m.id) {
          const pending = this.pendingCommands.get(m.id);
          if (pending) {
            clearTimeout(pending.timeout);
            this.pendingCommands.delete(m.id);
            pending.resolve({ success: !!m.success, message: m.message || '' });
          }
        }
      }
    });

    this.cliProc.on('exit', (code) => {
      console.log(`[Command] CLI exited with code ${code}`);
      for (const [id, pending] of this.pendingCommands) {
        clearTimeout(pending.timeout);
        pending.resolve({ success: false, message: 'CLI process exited' });
        this.pendingCommands.delete(id);
      }
      this.cliProc = undefined;
    });

    this.cliProc.on('error', (err) => {
      console.error('[Command] CLI spawn error:', err);
    });

    return { success: true, message: 'CLI started. Devices will appear automatically.' };
  }

  private stopCLI(): CommandResult {
    const pid = this.getCLIPid();
    if (!pid) {
      return { success: false, message: 'CLI is not running' };
    }

    console.log(`[Command] Stopping CLI (PID ${pid})...`);
    try {
      execSync(`taskkill /PID ${pid} /T`, { timeout: 5000 });
      return { success: true, message: 'CLI stopped gracefully.' };
    } catch (err) {
      console.error('[Command] Graceful stop failed, forcing...', err);
      try {
        execSync(`taskkill /F /PID ${pid} /T`, { timeout: 3000 });
        return { success: true, message: 'CLI force-stopped.' };
      } catch (forceErr) {
        return { success: false, message: `Failed to stop CLI: ${forceErr}` };
      }
    }
  }

  private async scanRestart(): Promise<CommandResult> {
    const pid = this.getCLIPid();
    if (pid) {
      console.log('[Command] Restarting CLI for fresh BLE scan...');
      this.stopCLI();
      await new Promise((r) => setTimeout(r, 3000));
    }
    return this.startCLI();
  }

  private releaseDevices(): CommandResult {
    const pid = this.getCLIPid();
    if (pid) {
      this.stopCLI();
    }

    console.log('[Command] Running release...');
    try {
      execSync('npx tsx src/core/index.ts --release', {
        cwd: CLI_ROOT,
        timeout: 30000,
        encoding: 'utf-8',
      });
      return { success: true, message: 'Devices released.' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, message: `Release failed: ${msg}` };
    }
  }

  private sendDeviceCommand(action: string, deviceId: string): Promise<CommandResult> {
    return new Promise((resolve) => {
      if (!this.cliProc || this.cliProc.killed) {
        resolve({ success: false, message: 'CLI not running' });
        return;
      }

      const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const timeout = setTimeout(() => {
        this.pendingCommands.delete(id);
        resolve({ success: false, message: 'Command timeout (CLI did not respond)' });
      }, 15000);

      this.pendingCommands.set(id, { resolve, timeout });
      this.cliProc.send({ id, action, deviceId });
    });
  }
}
