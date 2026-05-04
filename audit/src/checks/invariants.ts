// Pattern-based invariant checks over the repo (no build / no network).

import { readFileSync, existsSync } from 'node:fs';
import fg from 'fast-glob';
import { join, relative } from 'node:path';

import type { CheckContext } from '../context.js';
import type { Area, Issue, ModuleResult, Severity } from '../types.js';

const APPS_TS = 'apps/**/*.{ts,tsx}';
const APPS_CORE = 'apps/cli/src/core/**/*.ts';
const SCRIPTS_PS1 = 'scripts/**/*.ps1';

export async function runInvariants(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  let count = 0;
  const notes: string[] = [];

  // --- 1. Hardcoded absolute Windows paths in TS sources (blocker) ---
  const absWin = /['"][A-Za-z]:\\[^'"]+['"]/;
  const tsFiles = await fg(APPS_TS, { cwd: ctx.repoRoot, ignore: ['**/node_modules/**', '**/dist/**'] });
  for (const file of tsFiles) {
    const norm = file.replace(/\\/g, '/');
    if (norm.includes('/src/tools/') || norm.includes('/src/legacy/')) continue;
    const full = join(ctx.repoRoot, file);
    const text = readFileSync(full, 'utf-8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!absWin.test(line)) continue;
      if (line.trim().startsWith('//')) continue;
      count += 1;
      ctx.write({
        id: `INV-abs-win-path:${rel(ctx, file)}:${i + 1}`,
        severity: 'blocker',
        area: 'invariants',
        file: rel(ctx, file),
        line: i + 1,
        message: 'Hard-coded absolute Windows path in TypeScript — breaks CI / other machines.',
        suggestedFix: 'Resolve paths via import.meta.url / __dirname / env (e.g. NEIRY_REPO_ROOT).',
        planRef: 'AGENTS.md — portability',
        repro: `rg "['\\"][A-Za-z]:\\\\\\\\" ${file}`,
      });
    }
  }

  // --- 2. `?? []` / `?? {}` inside zustand selector `(s) =>` (blocker) ---
  // Fresh [] / {} inside a zustand selector call — breaks referential equality.
  const zustandBad = /use\w+Store\s*\([\s\S]{0,120}?\?\?\s*(\[\s*\]|\{\s*\})/;
  const dashStores = await fg('apps/dashboard/src/stores/**/*.ts', {
    cwd: ctx.repoRoot,
    ignore: ['**/node_modules/**'],
  });
  for (const file of dashStores) {
    const full = join(ctx.repoRoot, file);
    const text = readFileSync(full, 'utf-8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!zustandBad.test(lines[i])) continue;
      count += 1;
      ctx.write({
        id: `INV-zustand-fresh-literal:${rel(ctx, file)}:${i + 1}`,
        severity: 'blocker',
        area: 'invariants',
        file: rel(ctx, file),
        line: i + 1,
        message:
          'Zustand selector returns `?? []` or `?? {}` — new reference every render → infinite re-render loop.',
        suggestedFix: 'Use a module-level `const EMPTY_* = [] as const` (stable reference).',
        planRef: 'apps/dashboard/src/stores/artifactStore.ts (NO_ARTIFACT_EVENTS pattern)',
      });
    }
  }

  // --- 3. PowerShell `set FOO=` outside cmd /k string (major) ---
  const ps1 = await fg(SCRIPTS_PS1, { cwd: ctx.repoRoot });
  for (const file of ps1) {
    const full = join(ctx.repoRoot, file);
    const text = readFileSync(full, 'utf-8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!/^set\s+[A-Za-z_][A-Za-z0-9_]*=/.test(trimmed)) continue;
      // Inside a double-quoted cmd string we cannot reliably detect; heuristic:
      // if line is only `set X=y` at column 0 in a .ps1, it's wrong for pwsh.
      if (trimmed.includes('cmd.exe')) continue;
      count += 1;
      ctx.write({
        id: `INV-ps-set-env:${rel(ctx, file)}:${i + 1}`,
        severity: 'major',
        area: 'invariants',
        file: rel(ctx, file),
        line: i + 1,
        message:
          'Bare `set VAR=value` in a .ps1 file — PowerShell does not set process env for children this way.',
        suggestedFix: 'Use `$env:VAR = \"value\"` or keep `set` only inside `cmd /c \"...\"` / `cmd /k \"...\"` literals.',
        planRef: 'docs/ops/GOLDEN_RULES.md — Windows shell pitfalls',
      });
    }
  }

  // --- 4. CLI core importing from tools/ or legacy/ (blocker) ---
  const coreFiles = await fg(APPS_CORE, { cwd: ctx.repoRoot, ignore: ['**/node_modules/**'] });
  const badImport = /from\s+['"]\.\.\/(tools|legacy)\//;
  for (const file of coreFiles) {
    const full = join(ctx.repoRoot, file);
    const text = readFileSync(full, 'utf-8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!badImport.test(lines[i])) continue;
      count += 1;
      ctx.write({
        id: `INV-cli-core-import:${rel(ctx, file)}:${i + 1}`,
        severity: 'blocker',
        area: 'invariants',
        file: rel(ctx, file),
        line: i + 1,
        message: 'apps/cli/src/core must not import from ../tools/ or ../legacy/.',
        suggestedFix: 'Move shared code into core/ or call tools as a subprocess.',
        planRef: 'AGENTS.md — Directory Rules — apps/cli/src/core/',
      });
    }
  }

  // --- 5. new WebSocket('ws://localhost — prefer env / hostname (minor) ---
  const wsLocal = /new\s+WebSocket\s*\(\s*['"]ws:\/\/localhost/;
  for (const file of tsFiles) {
    if (!file.includes('dashboard')) continue;
    const full = join(ctx.repoRoot, file);
    const text = readFileSync(full, 'utf-8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!wsLocal.test(lines[i])) continue;
      count += 1;
      ctx.write({
        id: `INV-ws-localhost-literal:${rel(ctx, file)}:${i + 1}`,
        severity: 'minor',
        area: 'invariants',
        file: rel(ctx, file),
        line: i + 1,
        message: 'Hard-coded ws://localhost — may break when the page is served from 127.0.0.1.',
        suggestedFix: 'Use VITE_GATEWAY_WS_URL or derive host from window.location.hostname.',
      });
    }
  }

  notes.push(`Scanned ${tsFiles.length} TS/TSX files under apps/.`);
  return {
    module: 'invariants',
    area: 'invariants',
    durationMs: Date.now() - t0,
    exitCode: count > 0 ? 1 : 0,
    issueCount: count,
    notes,
  };
}

function rel(ctx: CheckContext, file: string): string {
  return relative(ctx.repoRoot, join(ctx.repoRoot, file)).replace(/\\/g, '/');
}
