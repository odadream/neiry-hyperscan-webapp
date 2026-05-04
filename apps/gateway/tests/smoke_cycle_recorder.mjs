#!/usr/bin/env node
/**
 * Spawns Gateway with NEIRY_RUN_ID + NEIRY_CYCLE_DIR, connects over WS,
 * sends ui.event.v1, asserts ui.jsonl has ≥2 lines (cycle.start + client event).
 *
 * Usage:
 *   node apps/gateway/tests/smoke_cycle_recorder.mjs [--url ws://127.0.0.1:8081]
 *
 * Exit: 0 pass, 1 assertion fail, 2 setup / spawn fail.
 */

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import process from 'node:process';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { url: 'ws://127.0.0.1:8081', waitMs: 25000 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--url') {
      args.url = next;
      i++;
    } else if (a === '--wait-ms') {
      args.waitMs = Number(next);
      i++;
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node smoke_cycle_recorder.mjs [--url ws://127.0.0.1:8081] [--wait-ms 25000]');
      process.exit(0);
    } else {
      console.error(`[smoke_cycle] unknown arg: ${a}`);
      process.exit(2);
    }
  }
  return args;
}

function repoRoot() {
  return join(__dirname, '..', '..', '..');
}

async function waitForWs(url, maxMs) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const ok = await new Promise((resolve) => {
      const ws = new WebSocket(url);
      const t = setTimeout(() => {
        ws.terminate();
        resolve(false);
      }, 2000);
      ws.once('open', () => {
        clearTimeout(t);
        ws.close();
        resolve(true);
      });
      ws.once('error', () => {
        clearTimeout(t);
        resolve(false);
      });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function main() {
  const args = parseArgs(process.argv);
  const root = repoRoot();
  const runId = `cycle-smoke-${Date.now()}`;
  const cycleDir = join(root, 'var', 'logs', 'cycle', runId);
  mkdirSync(cycleDir, { recursive: true });

  const gwDir = join(root, 'apps', 'gateway');
  const env = {
    ...process.env,
    NEIRY_RUN_ID: runId,
    NEIRY_CYCLE_DIR: cycleDir,
    GATEWAY_SKIP_LSL: 'true',
    GATEWAY_SKIP_SYSTEM_MONITOR: 'true',
    GATEWAY_WS_PORT: '18081',
  };

  console.log(`[smoke_cycle] spawn Gateway runId=${runId} port=18081`);
  const tsxCli = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const child = spawn(process.execPath, [tsxCli, join(gwDir, 'src', 'index.ts')], {
    cwd: gwDir,
    env,
    stdio: 'ignore',
    windowsHide: true,
  });

  const url = 'ws://127.0.0.1:18081';
  const up = await waitForWs(url, args.waitMs);
  if (!up) {
    console.error('[smoke_cycle] FAIL: Gateway did not open WS in time');
    child.kill('SIGTERM');
    process.exit(2);
  }

  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
    setTimeout(() => reject(new Error('open timeout')), 5000);
  });

  ws.send(
    JSON.stringify({
      type: 'ui.event.v1',
      ts: Date.now(),
      kind: 'step.enter',
      step: 'A1',
      data: { via: 'smoke_cycle_recorder.mjs' },
    }),
  );
  await new Promise((r) => setTimeout(r, 500));
  ws.close();

  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));

  const uiPath = join(cycleDir, 'ui.jsonl');
  if (!existsSync(uiPath)) {
    console.error(`[smoke_cycle] FAIL: missing ${uiPath}`);
    process.exit(1);
  }
  const raw = readFileSync(uiPath, 'utf8');
  const lines = raw.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    console.error(`[smoke_cycle] FAIL: expected ≥2 lines in ui.jsonl, got ${lines.length}`);
    process.exit(1);
  }

  let sawStart = false;
  let sawStep = false;
  for (const line of lines) {
    try {
      const o = JSON.parse(line);
      if (o.kind === 'cycle.start') sawStart = true;
      if (o.kind === 'step.enter' && o.step === 'A1') sawStep = true;
    } catch {
      /* ignore */
    }
  }
  if (!sawStart || !sawStep) {
    console.error('[smoke_cycle] FAIL: missing cycle.start or step.enter A1 in ui.jsonl');
    process.exit(1);
  }

  console.log(`[smoke_cycle] PASS (${lines.length} lines in ui.jsonl)`);
  try {
    rmSync(cycleDir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('[smoke_cycle] uncaught:', e);
  process.exit(2);
});
