// Process Manager — prevents multiple CLI instances from conflicting
// Ensures only one active BLE session at a time

import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

const LOCK_FILE = join(tmpdir(), 'neiry-cli.lock');
const PID_FILE = join(tmpdir(), 'neiry-cli.pid');

export interface ProcessLock {
  pid: number;
  startTime: string;
  command: string;
  sessionDir: string;
}

export class ProcessManager {
  private lockPath: string;
  private pidPath: string;

  constructor() {
    this.lockPath = LOCK_FILE;
    this.pidPath = PID_FILE;
  }

  // Check if another CLI process is running
  isAnotherInstanceRunning(): boolean {
    if (!existsSync(this.pidPath)) return false;

    try {
      const data = readFileSync(this.pidPath, 'utf-8');
      const lock: ProcessLock = JSON.parse(data);

      // Check if process still exists
      try {
        process.kill(lock.pid, 0); // Signal 0 = check existence only
        return true;
      } catch {
        // Process is dead, stale lock
        this.clearLock();
        return false;
      }
    } catch {
      this.clearLock();
      return false;
    }
  }

  // Get info about running instance
  getRunningInstance(): ProcessLock | null {
    if (!existsSync(this.pidPath)) return null;
    try {
      const data = readFileSync(this.pidPath, 'utf-8');
      return JSON.parse(data);
    } catch {
      return null;
    }
  }

  // Acquire lock for current process
  acquireLock(command: string, sessionDir: string): boolean {
    if (this.isAnotherInstanceRunning()) {
      return false;
    }

    const lock: ProcessLock = {
      pid: process.pid,
      startTime: new Date().toISOString(),
      command,
      sessionDir,
    };

    try {
      writeFileSync(this.pidPath, JSON.stringify(lock, null, 2));
      return true;
    } catch {
      return false;
    }
  }

  // Release lock on exit
  releaseLock(): void {
    this.clearLock();
  }

  // Force kill stale processes
  killStaleProcesses(): { killed: number; errors: string[] } {
    const result = { killed: 0, errors: [] as string[] };

    if (!existsSync(this.pidPath)) return result;

    try {
      const data = readFileSync(this.pidPath, 'utf-8');
      const lock: ProcessLock = JSON.parse(data);

      if (lock.pid !== process.pid) {
        try {
          process.kill(lock.pid, 'SIGTERM');
          // Wait briefly for graceful exit
          let attempts = 0;
          while (attempts < 10) {
            try {
              process.kill(lock.pid, 0);
              // Still alive
              if (attempts === 5) {
                // Force kill after 500ms
                process.kill(lock.pid, 'SIGKILL');
              }
            } catch {
              // Dead
              result.killed++;
              break;
            }
            attempts++;
            // Use busy-wait instead of Atomics
            const start = Date.now();
            while (Date.now() - start < 100) { /* spin */ }
          }
        } catch (e) {
          result.errors.push(`Failed to kill ${lock.pid}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      result.errors.push(`Lock parse error: ${e instanceof Error ? e.message : String(e)}`);
    }

    this.clearLock();
    return result;
  }

  // List all node processes running CLI
  static listCliProcesses(): Array<{ pid: number; runtime: number; command: string }> {
    const result: Array<{ pid: number; runtime: number; command: string }> = [];

    try {
      // Use WMIC on Windows
      const { execSync } = require('child_process');
      const output = execSync(
        'wmic process where "name=\'node.exe\'" get ProcessId,CommandLine /format:csv',
        { encoding: 'utf-8', timeout: 5000 }
      );

      const lines = output.split('\n').filter((l: string) => l.trim() && !l.startsWith('Node'));
      for (const line of lines) {
        const parts = line.split(',').map((p: string) => p.trim());
        if (parts.length >= 3) {
          const pid = parseInt(parts[parts.length - 1], 10);
          const cmd = parts.slice(1, parts.length - 1).join(',');
          if (cmd.includes('index.ts') && !isNaN(pid)) {
            try {
              const proc = process.kill(pid, 0);
              // Get runtime from PID file or estimate
              result.push({ pid, runtime: -1, command: cmd });
            } catch {
              // Dead process
            }
          }
        }
      }
    } catch {
      // WMIC not available
    }

    return result;
  }

  private clearLock(): void {
    try {
      if (existsSync(this.pidPath)) unlinkSync(this.pidPath);
    } catch {
      // ignore
    }
  }
}

// Singleton instance
export const processManager = new ProcessManager();
