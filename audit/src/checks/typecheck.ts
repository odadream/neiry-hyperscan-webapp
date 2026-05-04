// Run `tsc --noEmit` (or `tsc -b`) per TypeScript workspace.

import { join } from 'node:path';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';
import { logRaw, runSpawn } from '../exec.js';

interface Target {
  name: string;
  cwd: string;
  args: string[];
}

const TARGETS: Target[] = [
  { name: 'cli', cwd: 'apps/cli', args: ['tsc', '--noEmit'] },
  { name: 'gateway', cwd: 'apps/gateway', args: ['tsc', '--noEmit'] },
  { name: 'esp32-bridge', cwd: 'apps/esp32-bridge', args: ['tsc', '--noEmit'] },
  { name: 'dashboard', cwd: 'apps/dashboard', args: ['tsc', '-b', '--noEmit'] },
];

export async function runTypecheck(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  let issueCount = 0;
  const notes: string[] = [];

  for (const t of TARGETS) {
    const cwd = join(ctx.repoRoot, t.cwd);
    const r = await runSpawn(cwd, 'npx', t.args);
    logRaw(ctx.rawDir, `typecheck-${t.name}`, r.stdout + '\n---\n' + r.stderr);
    if (r.code !== 0) {
      issueCount += parseTscErrors(ctx, t.name, r.stdout + r.stderr);
      notes.push(`${t.name}: FAIL (exit ${r.code})`);
    } else {
      notes.push(`${t.name}: OK`);
    }
  }

  return {
    module: 'typecheck',
    area: 'typecheck',
    durationMs: Date.now() - t0,
    exitCode: issueCount > 0 ? 1 : 0,
    issueCount,
    notes,
  };
}

function parseTscErrors(ctx: CheckContext, pkg: string, text: string): number {
  let n = 0;
  const re = /^(.+\.tsx?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    n += 1;
    const relPath = m[1].replace(/\\/g, '/');
    ctx.write({
      id: `TC-${pkg}-${m[4]}-${relPath}:${m[2]}`,
      severity: 'blocker',
      area: 'typecheck',
      file: relPath,
      line: Number(m[2]),
      column: Number(m[3]),
      message: `[${pkg}] ${m[5]}`,
      suggestedFix: 'Fix the TypeScript error locally, then re-run audit.',
      repro: `cd apps/${pkg} && npx tsc --noEmit`,
      meta: { code: m[4] },
    });
  }
  // Fallback: no structured lines but non-zero exit
  if (n === 0 && text.trim()) {
    ctx.write({
      id: `TC-${pkg}-unparsed`,
      severity: 'blocker',
      area: 'typecheck',
      message: `[${pkg}] tsc failed — see raw/typecheck-${pkg}.log`,
    });
    n = 1;
  }
  return n;
}
