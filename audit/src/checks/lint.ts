// Run ESLint on the Dashboard workspace (JSON stdout).

import { join } from 'node:path';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';
import { logRaw, runSpawn } from '../exec.js';

export async function runLint(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  const cwd = join(ctx.repoRoot, 'apps', 'dashboard');
  const r = await runSpawn(cwd, 'npx', ['eslint', '.', '--format', 'json', '--max-warnings', '99999']);
  logRaw(ctx.rawDir, 'lint-dashboard', r.stdout + '\n---\n' + r.stderr);

  let issueCount = 0;
  try {
    const arr = JSON.parse(r.stdout) as Array<{
      filePath: string;
      messages: Array<{ severity: number; line: number; message: string; ruleId: string | null }>;
    }>;
    for (const file of arr) {
      const tail = file.filePath.replace(/\\/g, '/');
      const rel = tail.includes('/apps/dashboard/')
        ? tail.split('/apps/dashboard/')[1] ?? tail
        : tail;
      for (const msg of file.messages) {
        if (msg.severity < 2) continue;
        issueCount += 1;
        ctx.write({
          id: `LINT-${msg.ruleId ?? 'unknown'}:${rel}:${msg.line}`,
          severity: 'major',
          area: 'lint',
          file: `apps/dashboard/${rel}`,
          line: msg.line,
          message: msg.message,
          suggestedFix: 'cd apps/dashboard && npm run lint:fix (if available) or fix manually.',
        });
      }
    }
  } catch {
    if (r.code !== 0) {
      issueCount += 1;
      ctx.write({
        id: 'LINT-dashboard-unparsed',
        severity: 'major',
        area: 'lint',
        message: 'Dashboard eslint failed or produced non-JSON — see raw/lint-dashboard.log',
      });
    }
  }

  return {
    module: 'lint',
    area: 'lint',
    durationMs: Date.now() - t0,
    exitCode: r.code !== 0 && issueCount === 0 ? 1 : issueCount > 0 ? 1 : 0,
    issueCount,
    notes: [`dashboard eslint exit ${r.code}`],
  };
}
