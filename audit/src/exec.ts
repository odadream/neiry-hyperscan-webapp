// Small promise wrapper around child_process.spawn for audit modules.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface SpawnResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runSpawn(
  cwd: string,
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<SpawnResult> {
  // Do not use shell for pwsh — repo paths often contain spaces and cmd.exe
  // quoting breaks `-File D:\...\LAB Neiry\...\script.ps1`.
  const useShell =
    process.platform === 'win32' && (command === 'npm' || command === 'npx');

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: { ...env, FORCE_COLOR: '0', CI: '1' },
      windowsHide: true,
      shell: useShell,
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr?.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

export function logRaw(rawDir: string, name: string, text: string): void {
  writeFileSync(join(rawDir, `${name}.log`), text, 'utf-8');
}
