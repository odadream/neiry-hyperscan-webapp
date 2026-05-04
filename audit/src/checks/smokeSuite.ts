// Gateway smoke scripts (Node). When invoked as a standalone module (`-Module smoke`)
// the Gateway must already be listening on 8081. In the default live audit these
// are executed from `servicesUp.ts` **before** the headless stack is torn down.

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';
import { logRaw, runSpawn } from '../exec.js';

const SMOKES: { id: string; args: string[] }[] = [
  {
    id: 'smoke_dashboard_v3_protocol',
    args: ['apps/gateway/tests/smoke_dashboard_v3_protocol.mjs', '--window-ms', '5000'],
  },
  {
    id: 'smoke_command_relay',
    args: ['apps/gateway/tests/smoke_command_relay.mjs', '--timeout-ms', '8000'],
  },
  {
    id: 'smoke_ga_frame',
    args: [
      'apps/gateway/tests/smoke_ga_frame.mjs',
      '--duration',
      '6',
      '--min-rate',
      '5',
      '--warmup',
      '1',
      '--min-devices',
      '1',
    ],
  },
  {
    id: 'smoke_gc_health',
    args: ['apps/gateway/tests/smoke_gc_health.mjs', '--duration', '4', '--min-msgs', '2'],
  },
];

/** Returns number of failed smoke scripts (0 = all pass). */
export async function runGatewaySmokeNodes(ctx: CheckContext): Promise<number> {
  let failures = 0;
  ctx.write({
    id: 'SMOKE-d1-bundle-skipped',
    severity: 'info',
    area: 'smoke',
    message:
      'smoke_d1_bundle_rate.py is not run here: it needs an exclusive UDP bind on the DSP→Gateway OSC port while Gateway is down. Use scripts/d0-dsp-engine-gate.ps1 for D1 bundle-rate coverage.',
    planRef: 'scripts/d0-dsp-engine-gate.ps1',
  });

  for (const s of SMOKES) {
    const r = await runSpawn(ctx.repoRoot, 'node', s.args);
    logRaw(ctx.rawDir, s.id, r.stdout + '\n---\n' + r.stderr);
    if (r.code !== 0) {
      failures += 1;
      ctx.write({
        id: `SMOKE-${s.id}-exit-${r.code}`,
        severity: 'major',
        area: 'smoke',
        message: `Smoke script ${s.args[0]} failed with exit code ${r.code}.`,
        suggestedFix: `cd "${ctx.repoRoot}" && node ${s.args.join(' ')}`,
      });
    }
  }
  return failures;
}

export async function runSmokeSuite(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  const failures = await runGatewaySmokeNodes(ctx);
  return {
    module: 'smoke',
    area: 'smoke',
    durationMs: Date.now() - t0,
    exitCode: failures > 0 ? 1 : 0,
    issueCount: failures + 1,
    notes: [`standalone smoke (Gateway must be up): ${failures} failure(s) + 1 info`],
  };
}
