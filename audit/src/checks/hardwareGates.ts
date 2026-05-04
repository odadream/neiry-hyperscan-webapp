// Optional lab gates (E0 / E1). Requires hardware / COM — may fail on CI.

import { join } from 'node:path';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';
import { logRaw, runSpawn } from '../exec.js';

const E0_MIN_STREAMS = 3;
const E1_MIN_STREAMS = 6;

const GATES: { id: string; script: string; minStreams: number }[] = [
  { id: 'HW-e0', script: 'scripts/e0-edge-gate.ps1', minStreams: E0_MIN_STREAMS },
  { id: 'HW-e1', script: 'scripts/e1-multi-bridge-gate.ps1', minStreams: E1_MIN_STREAMS },
];

function fleetHealthUrl(): string {
  const raw = process.env.GATEWAY_FLEET_CONTROL_URL?.trim();
  const base =
    raw && raw.length > 0 ? raw.replace(/\/+$/, '') : 'http://127.0.0.1:18888';
  return `${base}/health`;
}

async function fleetHealthOk(healthUrl: string): Promise<boolean> {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 2500);
    const r = await fetch(healthUrl, { signal: ac.signal });
    clearTimeout(t);
    return r.ok;
  } catch {
    return false;
  }
}

/** Returns stream count, or -1 if pylsl unavailable. */
async function countNeiryLslStreams(repoRoot: string): Promise<number> {
  const script = join(repoRoot, 'audit', 'scripts', 'count-neiry-lsl-streams.py');
  const r = await runSpawn(repoRoot, 'python', [script]);
  const lines = r.stdout
    .split(/\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const last = lines[lines.length - 1] ?? '';
  const v = parseInt(last, 10);
  return Number.isFinite(v) ? v : 0;
}

export async function runHardwareGates(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  let issueCount = 0;
  const notes: string[] = [];

  const rawCount = await countNeiryLslStreams(ctx.repoRoot);
  const pylslMissing = rawCount < 0;
  const n = pylslMissing ? 0 : rawCount;
  const healthUrl = fleetHealthUrl();
  const fleetOk = await fleetHealthOk(healthUrl);

  if (pylslMissing) {
    notes.push('pylsl not importable; lab gates skipped');
    ctx.write({
      id: 'HW-pylsl-missing',
      severity: 'info',
      area: 'smoke',
      message:
        'pylsl not available — cannot probe LSL; E0/E1 skipped. Install pylsl to enable hardware gates.',
      suggestedFix: 'pip install pylsl',
    });
    return {
      module: 'hardwareGates',
      area: 'smoke',
      durationMs: Date.now() - t0,
      exitCode: 0,
      issueCount: 0,
      notes,
    };
  }

  notes.push(`Neiry EEG LSL streams (quick probe): ${n}`);
  notes.push(`fleet ${healthUrl}: ${fleetOk ? 'ok' : 'unreachable'}`);

  if (n < E0_MIN_STREAMS) {
    notes.push('E0/E1 skipped (insufficient LSL)');
    ctx.write({
      id: 'HW-e0-e1-skipped-no-lsl',
      severity: 'info',
      area: 'smoke',
      message: `E0 (≥${E0_MIN_STREAMS}) and E1 skipped: detected ${n} Neiry EEG LSL stream(s). Start bridge + headsets for lab audit.`,
      meta: { neiryEegStreams: n },
    });
    return {
      module: 'hardwareGates',
      area: 'smoke',
      durationMs: Date.now() - t0,
      exitCode: 0,
      issueCount: 0,
      notes,
    };
  }

  const e1Runnable = n >= E1_MIN_STREAMS && fleetOk;
  if (!e1Runnable) {
    const reasons: string[] = [];
    if (n < E1_MIN_STREAMS) {
      reasons.push(`need ≥${E1_MIN_STREAMS} Neiry EEG LSL streams for default E1 (have ${n})`);
    }
    if (!fleetOk) {
      reasons.push(`fleet health not reachable (${healthUrl})`);
    }
    ctx.write({
      id: 'HW-e1-skipped',
      severity: 'info',
      area: 'smoke',
      message: `E1 skipped: ${reasons.join('; ')}.`,
      suggestedFix:
        'For E1: start fleet orchestrator (see scripts/e1-multi-bridge-gate.ps1) and ensure ≥6 Neiry EEG streams.',
      meta: { neiryEegStreams: n, fleetOk },
    });
  }

  for (const g of GATES) {
    if (g.minStreams === E1_MIN_STREAMS && !e1Runnable) {
      notes.push(`${g.script}: skipped (preflight)`);
      continue;
    }
    const r = await runSpawn(ctx.repoRoot, 'pwsh', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      join(ctx.repoRoot, g.script),
    ]);
    logRaw(ctx.rawDir, `hardware-${g.id}`, r.stdout + '\n---\n' + r.stderr);
    notes.push(`${g.script}: exit ${r.code}`);
    if (r.code !== 0) {
      issueCount += 1;
      ctx.write({
        id: `${g.id}-fail`,
        severity: 'major',
        area: 'smoke',
        message: `${g.script} failed (exit ${r.code}) — see raw/hardware-${g.id}.log`,
        suggestedFix: 'Run the gate manually with lab hardware connected; fix edge/fleet issues.',
      });
    }
  }

  return {
    module: 'hardwareGates',
    area: 'smoke',
    durationMs: Date.now() - t0,
    exitCode: issueCount > 0 ? 1 : 0,
    issueCount,
    notes,
  };
}
