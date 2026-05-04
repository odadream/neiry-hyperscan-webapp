// Headless live stack: mock LSL + DSP + Gateway + Vite preview, then WS probes.

import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import WebSocket from 'ws';

import type { CheckContext } from '../context.js';
import type { Issue, ModuleResult } from '../types.js';
import { logRaw } from '../exec.js';
import { runGatewaySmokeNodes } from './smokeSuite.js';

const SAMPLE_MAC = 'c3:d3:02:0e:6a:a8';

const PROBES: { scope: string; action: string; deviceId?: string; params?: Record<string, unknown> }[] = [
  { scope: 'global', action: 'scan' },
  { scope: 'global', action: 'rescan' },
  { scope: 'global', action: 'release' },
  { scope: 'global', action: 'connect_all' },
  { scope: 'global', action: 'disconnect_all' },
  { scope: 'global', action: 'pair_mode' },
  { scope: 'global', action: 'start_all' },
  { scope: 'global', action: 'stop_all' },
  { scope: 'device', action: 'connect', deviceId: SAMPLE_MAC },
  { scope: 'device', action: 'disconnect', deviceId: SAMPLE_MAC },
  { scope: 'device', action: 'start', deviceId: SAMPLE_MAC },
  { scope: 'device', action: 'stop', deviceId: SAMPLE_MAC },
  { scope: 'device', action: 'validate', deviceId: SAMPLE_MAC },
  { scope: 'device', action: 'bipolar.toggle', deviceId: SAMPLE_MAC, params: { enabled: true } },
  { scope: 'session', action: 'start' },
  { scope: 'session', action: 'stop' },
  { scope: 'calibration', action: 'start', deviceId: SAMPLE_MAC },
  { scope: 'system', action: 'reboot' },
];

function killPort(port: number): void {
  try {
    execSync(
      `powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }"`,
      { stdio: 'ignore', windowsHide: true },
    );
  } catch {
    /* ignore */
  }
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore', windowsHide: true });
    } else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

async function waitPort(port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.createConnection({ port, host: '127.0.0.1' });
      s.setTimeout(400);
      s.on('connect', () => {
        s.destroy();
        resolve(true);
      });
      s.on('error', () => resolve(false));
      s.on('timeout', () => {
        s.destroy();
        resolve(false);
      });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function spawnDetached(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }): ChildProcess {
  // Windows: shell only for npm/npx (see exec.ts). `python …` breaks when shell=true.
  const useShell =
    process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx' || cmd.toLowerCase() === 'cmd');
  const child = spawn(cmd, args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    shell: useShell,
  });
  child.unref();
  return child;
}

export async function runServicesUp(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  const children: ChildProcess[] = [];
  let issueCount = 0;
  const notes: string[] = [];

  const tryKill = (): void => {
    for (const c of children) killTree(c.pid);
    children.length = 0;
  };

  try {
    for (const p of [8081, 8082, 5173, 7000, 7002]) killPort(p);
    await new Promise((r) => setTimeout(r, 800));

    const tmpDir = join(ctx.repoRoot, 'var', 'temp');
    mkdirSync(tmpDir, { recursive: true });
    const tmpConf = join(tmpDir, `audit-dsp-${Date.now()}.json`);
    const origConf = join(ctx.repoRoot, 'apps', 'dsp-engine', 'config.json');
    const confObj = JSON.parse(readFileSync(origConf, 'utf-8')) as {
      osc: { gateway_port?: number };
      recorder: { auto_start_on_stream?: boolean; session_tag?: string };
    };
    confObj.osc = confObj.osc ?? {};
    confObj.osc.gateway_port = 7002;
    confObj.recorder = confObj.recorder ?? {};
    confObj.recorder.auto_start_on_stream = true;
    confObj.recorder.session_tag = `audit-${Date.now()}`;
    writeFileSync(tmpConf, JSON.stringify(confObj, null, 2), 'utf-8');

    const mockScript = join(ctx.repoRoot, 'apps', 'dsp-engine', 'tests', 'lsl-mock-generator.py');
    const mock = spawnDetached('python', [mockScript, '--n-devices', '12', '--config', tmpConf], {
      cwd: ctx.repoRoot,
    });
    children.push(mock);
    notes.push(`mock LSL pid=${mock.pid}`);
    await new Promise((r) => setTimeout(r, 2500));

    const dspSrc = join(ctx.repoRoot, 'apps', 'dsp-engine', 'src');
    const dsp = spawnDetached(
      'python',
      ['main.py'],
      { cwd: dspSrc, env: { ...process.env, DSP_CONFIG: tmpConf } },
    );
    children.push(dsp);
    notes.push(`dsp pid=${dsp.pid}`);
    await new Promise((r) => setTimeout(r, 4000));

    const gwDir = join(ctx.repoRoot, 'apps', 'gateway');
    const gw = spawnDetached(
      'npm',
      ['run', 'dev'],
      {
        cwd: gwDir,
        env: {
          ...process.env,
          GATEWAY_V2_FRAME_MODE: 'true',
          GATEWAY_SKIP_LSL: 'true',
          GATEWAY_SKIP_SYSTEM_MONITOR: 'true',
        },
      },
    );
    children.push(gw);
    notes.push(`gateway pid=${gw.pid}`);
    await new Promise((r) => setTimeout(r, 3000));

    const dashDir = join(ctx.repoRoot, 'apps', 'dashboard');
    const vite = spawnDetached('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', '5173'], {
      cwd: dashDir,
    });
    children.push(vite);
    notes.push(`vite preview pid=${vite.pid}`);

    const ok8082 = await waitPort(8082, 45_000);
    const ok8081 = await waitPort(8081, 45_000);
    const ok5173 = await waitPort(5173, 45_000);
    if (!ok8082) {
      issueCount += 1;
      ctx.write(svcIssue('SVC-port-8082', 'DSP control server did not open TCP 8082 in time.'));
    }
    if (!ok8081) {
      issueCount += 1;
      ctx.write(svcIssue('SVC-port-8081', 'Gateway WebSocket did not open TCP 8081 in time.'));
    }
    if (!ok5173) {
      issueCount += 1;
      ctx.write(svcIssue('SVC-port-5173', 'Vite preview did not open TCP 5173 in time.'));
    }

    if (ok5173) {
      try {
        const r = await fetch('http://127.0.0.1:5173/', { signal: AbortSignal.timeout(5000) });
        if (!r.ok) {
          issueCount += 1;
          ctx.write(svcIssue('SVC-vite-http', `Vite HTTP ${r.status}`));
        }
      } catch (e) {
        issueCount += 1;
        ctx.write(svcIssue('SVC-vite-http', `Vite HTTP probe failed: ${e instanceof Error ? e.message : String(e)}`));
      }
    }

    if (ok8082) {
      try {
        const r = await fetch('http://127.0.0.1:8082/api/status', { signal: AbortSignal.timeout(5000) });
        if (!r.ok) {
          issueCount += 1;
          ctx.write(svcIssue('SVC-dsp-status', `DSP /api/status returned ${r.status}`));
        }
      } catch (e) {
        issueCount += 1;
        ctx.write(svcIssue('SVC-dsp-status', `DSP /api/status failed: ${e instanceof Error ? e.message : String(e)}`));
      }
    }

    if (ok8081) {
      try {
        issueCount += await probeWsCommands(ctx);
        // Gateway smokes must run while the stack is still up (before teardown).
        issueCount += await runGatewaySmokeNodes(ctx);
      } catch (e) {
        issueCount += 1;
        ctx.write({
          id: 'SVC-ws-probe-fail',
          severity: 'major',
          area: 'services',
          message: `WebSocket command probe failed: ${e instanceof Error ? e.message : String(e)}`,
        });
      }
    }
  } catch (e) {
    issueCount += 1;
    ctx.write({
      id: 'SVC-crash',
      severity: 'blocker',
      area: 'services',
      message: `servicesUp crashed: ${e instanceof Error ? e.message : String(e)}`,
    });
  } finally {
    tryKill();
    for (const p of [8081, 8082, 5173]) killPort(p);
    await new Promise((r) => setTimeout(r, 500));
  }

  return {
    module: 'services',
    area: 'services',
    durationMs: Date.now() - t0,
    exitCode: issueCount > 0 ? 1 : 0,
    issueCount,
    notes,
  };
}

function svcIssue(id: string, message: string): Issue {
  return {
    id,
    severity: 'blocker',
    area: 'services',
    message,
    suggestedFix: 'Inspect raw/services-*.log in the audit run dir (if enabled) or run services manually.',
  };
}

async function probeWsCommands(ctx: CheckContext): Promise<number> {
  let n = 0;
  const url = 'ws://127.0.0.1:8081';
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
    setTimeout(() => reject(new Error('WS open timeout')), 10_000);
  });

  const pending = new Map<string, () => void>();
  ws.on('message', (buf) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(buf.toString()) as Record<string, unknown>;
    } catch {
      return;
    }
    if (msg.type !== 'command.ack') return;
    const ackId = msg.id;
    if (typeof ackId !== 'string') return;
    const fn = pending.get(ackId);
    if (fn) {
      pending.delete(ackId);
      fn();
    }
  });

  for (const p of PROBES) {
    const id = `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload: Record<string, unknown> = {
      type: 'command',
      id,
      scope: p.scope,
      action: p.action,
    };
    if (p.deviceId) payload.deviceId = p.deviceId;
    if (p.params) payload.params = p.params;

    const ok = await new Promise<boolean>((resolve) => {
      const t = setTimeout(() => {
        pending.delete(id);
        resolve(false);
      }, 7000);
      pending.set(id, () => {
        clearTimeout(t);
        resolve(true);
      });
      ws.send(JSON.stringify(payload));
    });

    if (!ok) {
      n += 1;
      ctx.write({
        id: `SVC-no-ack:${p.scope}:${p.action}`,
        severity: 'major',
        area: 'services',
        message: `No command.ack within 7s for scope='${p.scope}' action='${p.action}'`,
        suggestedFix: 'Verify Gateway command routing and that backends (CLI/DSP) respond.',
      });
    }
  }

  ws.close();
  logRaw(ctx.rawDir, 'services-ws-probes', `probed ${PROBES.length} commands, failures=${n}`);
  return n;
}
