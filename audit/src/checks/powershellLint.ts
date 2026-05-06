// Run PSScriptAnalyzer via scripts/ps-lint.ps1 (PowerShell 7+).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';
import { logRaw, runSpawn } from '../exec.js';

function pwshBinary(): string {
  return process.platform === 'win32' ? 'pwsh.exe' : 'pwsh';
}

export async function runPowershellLint(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  const script = join(ctx.repoRoot, 'scripts', 'ps-lint.ps1');
  const outJson = join(ctx.rawDir, 'powershell-lint.json');
  const cmd = pwshBinary();
  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    script,
    '-RepoRoot',
    ctx.repoRoot,
    '-OutJson',
    outJson,
  ];
  const r = await runSpawn(ctx.repoRoot, cmd, args);
  logRaw(ctx.rawDir, 'powershell-lint', r.stdout + '\n---\n' + r.stderr);

  if (r.code === 3) {
    ctx.write({
      id: 'PSLINT-module-missing',
      severity: 'major',
      area: 'lint',
      message:
        'PSScriptAnalyzer not installed (ps-lint exit 3). Install-Module PSScriptAnalyzer -Scope CurrentUser.',
      suggestedFix: 'See docs/ops/powershell-lint.md',
    });
    return {
      module: 'powershellLint',
      area: 'lint',
      durationMs: Date.now() - t0,
      exitCode: 1,
      issueCount: 1,
      notes: ['PSScriptAnalyzer module missing'],
    };
  }

  let issueCount = 0;
  if (r.code === 1) {
    try {
      const raw = readFileSync(outJson, 'utf-8');
      type Row = {
        severity: string;
        ruleName: string;
        scriptPath: string;
        line: number;
        message: string;
      };
      const parsed: unknown = JSON.parse(raw);
      const arr = (Array.isArray(parsed) ? parsed : [parsed]) as Row[];
      for (const row of arr) {
        if (row.severity !== 'ParseError' && row.severity !== 'Error') continue;
        issueCount += 1;
        ctx.write({
          id: `PSLINT-${row.ruleName}:${row.scriptPath}:${row.line}`,
          severity: 'major',
          area: 'lint',
          file: row.scriptPath,
          line: row.line,
          message: row.message,
          suggestedFix: 'Fix PSScriptAnalyzer Error rule; or adjust PSScriptAnalyzerSettings.psd1 with team agreement.',
        });
      }
    } catch {
      issueCount += 1;
      ctx.write({
        id: 'PSLINT-unparsed',
        severity: 'major',
        area: 'lint',
        message: 'PSScriptAnalyzer reported failure but JSON was not readable — see raw/powershell-lint.log',
      });
    }
  }

  const ok = r.code === 0;
  return {
    module: 'powershellLint',
    area: 'lint',
    durationMs: Date.now() - t0,
    exitCode: ok ? 0 : 1,
    issueCount,
    notes: [`ps-lint exit ${r.code}`, `issues recorded ${issueCount}`],
  };
}
