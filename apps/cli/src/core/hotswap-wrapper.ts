// HotSwap Wrapper — Node.js interface to Python HotSwap v3

import { spawn, ChildProcess } from 'child_process';
import { join } from 'path';

export interface HotSwapAdapter {
  name: string;
  type: string;
  chip: string;
  host: string;
  status: string;
  mac?: string;
}

export interface HotSwapDevice {
  mac: string;
  serial: string;
  name: string;
  color: string;
  status: string;
  adapter?: string;
}

export interface HotSwapStatus {
  adapters: HotSwapAdapter[];
  devices: HotSwapDevice[];
  timestamp: string;
}

export class HotSwapWrapper {
  private pythonPath: string;
  private hotswapPath: string;

  constructor() {
    this.pythonPath = 'python';
    this.hotswapPath = join(process.cwd(), 'src', 'tools', 'hotswap', 'hotswap.py');
  }

  private async runCommand(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      const proc = spawn(this.pythonPath, [this.hotswapPath, ...args], {
        cwd: process.cwd(),
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data: Buffer) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      proc.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`HotSwap exit code ${code}: ${stderr || stdout}`));
        } else {
          resolve(stdout);
        }
      });

      proc.on('error', (err) => {
        reject(err);
      });
    });
  }

  async status(): Promise<HotSwapStatus> {
    try {
      const output = await this.runCommand(['status', '--json']);
      return JSON.parse(output);
    } catch (e) {
      // Fallback: return empty status if HotSwap not available
      return {
        adapters: [],
        devices: [],
        timestamp: new Date().toISOString(),
      };
    }
  }

  async discover(): Promise<HotSwapAdapter[]> {
    try {
      const output = await this.runCommand(['discover', '--json']);
      return JSON.parse(output);
    } catch (e) {
      return [];
    }
  }

  async audit(): Promise<{ issues: string[]; fixed: string[] }> {
    try {
      const output = await this.runCommand(['audit', '--json']);
      return JSON.parse(output);
    } catch (e) {
      return { issues: [], fixed: [] };
    }
  }

  async acquire(deviceMac: string, adapterName: string): Promise<boolean> {
    try {
      await this.runCommand(['acquire', deviceMac, adapterName]);
      return true;
    } catch (e) {
      return false;
    }
  }

  async release(deviceMac: string): Promise<boolean> {
    try {
      await this.runCommand(['release', deviceMac]);
      return true;
    } catch (e) {
      return false;
    }
  }
}
