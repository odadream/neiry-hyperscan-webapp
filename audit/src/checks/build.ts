// Production build checks: dashboard (vite), gateway (tsc emit), dsp-engine import.

import { join } from 'node:path';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';
import { logRaw, runSpawn } from '../exec.js';

export async function runBuild(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  let issueCount = 0;
  const notes: string[] = [];

  // Dashboard
  const dash = join(ctx.repoRoot, 'apps', 'dashboard');
  const d = await runSpawn(dash, 'npm', ['run', 'build']);
  logRaw(ctx.rawDir, 'build-dashboard', d.stdout + '\n---\n' + d.stderr);
  if (d.code !== 0) {
    issueCount += 1;
    ctx.write({
      id: 'BUILD-dashboard',
      severity: 'blocker',
      area: 'build',
      message: 'apps/dashboard `npm run build` failed — see raw/build-dashboard.log',
      suggestedFix: 'cd apps/dashboard && npm run build',
    });
    notes.push('dashboard: FAIL');
  } else {
    notes.push('dashboard: OK');
  }

  // Gateway dist
  const gw = join(ctx.repoRoot, 'apps', 'gateway');
  const g = await runSpawn(gw, 'npm', ['run', 'build']);
  logRaw(ctx.rawDir, 'build-gateway', g.stdout + '\n---\n' + g.stderr);
  if (g.code !== 0) {
    issueCount += 1;
    ctx.write({
      id: 'BUILD-gateway',
      severity: 'blocker',
      area: 'build',
      message: 'apps/gateway `npm run build` (tsc) failed — see raw/build-gateway.log',
      suggestedFix: 'cd apps/gateway && npm run build',
    });
    notes.push('gateway: FAIL');
  } else {
    notes.push('gateway: OK');
  }

  // DSP engine — verify main module imports (syntax / deps) without running LSL loop
  const dspSrc = join(ctx.repoRoot, 'apps', 'dsp-engine', 'src');
  const py = await runSpawn(dspSrc, 'python', ['-c', 'import main; print("ok")']);
  logRaw(ctx.rawDir, 'build-dsp-import', py.stdout + '\n---\n' + py.stderr);
  if (py.code !== 0) {
    issueCount += 1;
    ctx.write({
      id: 'BUILD-dsp-import',
      severity: 'blocker',
      area: 'build',
      message: 'apps/dsp-engine/src/main.py failed to import — see raw/build-dsp-import.log',
      suggestedFix: 'cd apps/dsp-engine && python -m pip install -r requirements.txt (if any) then retry.',
    });
    notes.push('dsp-engine import: FAIL');
  } else {
    notes.push('dsp-engine import: OK');
  }

  return {
    module: 'build',
    area: 'build',
    durationMs: Date.now() - t0,
    exitCode: issueCount > 0 ? 1 : 0,
    issueCount,
    notes,
  };
}
