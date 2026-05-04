// Cross-check planned-architecture-master.md references vs scripts on disk.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import fg from 'fast-glob';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';

export async function runPlanCompliance(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  let n = 0;
  const notes: string[] = [];

  const masterPath = join(ctx.repoRoot, 'docs/architecture/planned-architecture-master.md');
  const master = readFileSync(masterPath, 'utf-8');

  const backtickScripts = new Set<string>();
  for (const m of master.matchAll(/`scripts\/([a-z0-9-]+\.ps1)`/g)) {
    backtickScripts.add(m[1]);
  }
  for (const script of backtickScripts) {
    const rel = `scripts/${script}`;
    if (existsSync(join(ctx.repoRoot, rel))) continue;
    n += 1;
    ctx.write({
      id: `PLAN-doc-missing:${script}`,
      severity: 'info',
      area: 'plan',
      file: rel,
      message: `planned-architecture-master.md references \`${rel}\` but the file is not in the repo.`,
      suggestedFix: 'Restore the script or fix the documentation link.',
      planRef: masterPath,
    });
  }

  const gateScripts = await fg('scripts/*-gate.ps1', { cwd: ctx.repoRoot });
  for (const rel of gateScripts) {
    const base = rel.split('/').pop() ?? rel;
    if (!/^(e[0-9]|g-[a-z]|d[0-9])-.*-gate\.ps1$/i.test(base)) continue;
    if (master.includes(base)) continue;
    n += 1;
    ctx.write({
      id: `PLAN-gate-unmentioned:${base}`,
      severity: 'info',
      area: 'plan',
      file: rel,
      message: `Gate script exists on disk but is not referenced from planned-architecture-master.md (search: ${base}).`,
      suggestedFix: 'Add a §6 / §10 row + link when introducing a new gate.',
    });
  }

  notes.push(`doc-linked scripts: ${backtickScripts.size}, *-gate.ps1 on disk: ${gateScripts.length}`);
  return {
    module: 'plan',
    area: 'plan',
    durationMs: Date.now() - t0,
    exitCode: 0,
    issueCount: n,
    notes,
  };
}
