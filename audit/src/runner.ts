// Audit orchestrator. Wires the check modules into a single run.
//
// Modes:
//   - static    : invariants, typecheck, lint, build, contracts, plan
//   - live      : static modules + servicesUp + smokeSuite
//   - hardware  : live + e0/e1 lab gates (delegated to check)
//
// Each check exports `run(ctx) -> Promise<ModuleResult>` and emits issues
// via `ctx.write(issue)`. Runner sequences them, collects results, and
// writes report.json + summary.md + issues.jsonl to var/audit/run-<iso>/.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeDiff } from './diffWithPrevious.js';
import { IssueWriter } from './issueWriter.js';
import { renderSummary } from './summary.js';
import type { Issue, ModuleResult, RunReport } from './types.js';

import type { CheckContext } from './context.js';
import { runInvariants } from './checks/invariants.js';
import { runTypecheck } from './checks/typecheck.js';
import { runLint } from './checks/lint.js';
import { runPowershellLint } from './checks/powershellLint.js';
import { runBuild } from './checks/build.js';
import { runContracts } from './checks/contracts.js';
import { runPlanCompliance } from './checks/planCompliance.js';
import { runServicesUp } from './checks/servicesUp.js';
import { runSmokeSuite } from './checks/smokeSuite.js';
import { runHardwareGates } from './checks/hardwareGates.js';

export type Mode = 'static' | 'live' | 'hardware';

export interface RunnerOptions {
  mode: Mode;
  /** When set, only this single module is run (others skipped). */
  onlyModule?: string;
  /** Repository root (defaults to two levels up from this file). */
  repoRoot?: string;
}

interface CheckDef {
  name: string;
  fn: (ctx: CheckContext) => Promise<ModuleResult>;
  /** Modes this check participates in. */
  modes: Mode[];
}

const CHECKS: CheckDef[] = [
  { name: 'invariants', fn: runInvariants, modes: ['static', 'live', 'hardware'] },
  { name: 'typecheck', fn: runTypecheck, modes: ['static', 'live', 'hardware'] },
  { name: 'lint', fn: runLint, modes: ['static', 'live', 'hardware'] },
  { name: 'powershellLint', fn: runPowershellLint, modes: ['static', 'live', 'hardware'] },
  { name: 'build', fn: runBuild, modes: ['static', 'live', 'hardware'] },
  { name: 'contracts', fn: runContracts, modes: ['static', 'live', 'hardware'] },
  { name: 'plan', fn: runPlanCompliance, modes: ['static', 'live', 'hardware'] },
  { name: 'services', fn: runServicesUp, modes: ['live', 'hardware'] },
  { name: 'smoke', fn: runSmokeSuite, modes: [] },
  { name: 'hardwareGates', fn: runHardwareGates, modes: ['hardware'] },
];

function defaultRepoRoot(): string {
  // src/runner.ts -> src -> audit -> repoRoot
  const here = fileURLToPath(import.meta.url);
  return resolve(here, '..', '..', '..');
}

function isoStamp(): string {
  // Filesystem-friendly ISO: 2026-05-04T00-12-34
  return new Date().toISOString().replace(/[:]/g, '-').replace(/\..+/, '');
}

export async function runAudit(opts: RunnerOptions): Promise<RunReport> {
  const repoRoot = opts.repoRoot ?? defaultRepoRoot();
  const stamp = isoStamp();
  const runDir = join(repoRoot, 'var', 'audit', `run-${stamp}`);
  const rawDir = join(runDir, 'raw');
  mkdirSync(rawDir, { recursive: true });

  const issuesFile = join(runDir, 'issues.jsonl');
  const writer = new IssueWriter(issuesFile);

  const startedAt = new Date().toISOString();
  const startMs = Date.now();

  const ctx: CheckContext = {
    repoRoot,
    runDir,
    rawDir,
    write: (i) => writer.add(i),
  };

  const selected = CHECKS.filter((c) => {
    if (opts.onlyModule) return c.name === opts.onlyModule;
    if (c.modes.length === 0) return false;
    return c.modes.includes(opts.mode);
  });

  console.log(`[audit] mode=${opts.mode} run=${stamp} repo=${repoRoot}`);
  console.log(`[audit] modules: ${selected.map((c) => c.name).join(', ')}`);

  const results: ModuleResult[] = [];
  for (const check of selected) {
    console.log(`[audit] -> ${check.name}`);
    const t0 = Date.now();
    let res: ModuleResult;
    try {
      res = await check.fn(ctx);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      writer.add({
        id: `RUNNER-${check.name}-crashed`,
        severity: 'major',
        area: areaForModule(check.name),
        message: `Check module ${check.name} threw: ${message}`,
        suggestedFix: 'See raw/<module>.log for stack trace; usually a bug in the check itself.',
      });
      res = {
        module: check.name,
        area: areaForModule(check.name),
        durationMs: Date.now() - t0,
        exitCode: 99,
        issueCount: 0,
        notes: [`Crashed: ${message}`],
      };
    }
    results.push(res);
    console.log(
      `[audit]    ${check.name}: ${(res.durationMs / 1000).toFixed(1)}s · ${res.issueCount} issues · exit ${res.exitCode}`,
    );
  }

  const finishedAt = new Date().toISOString();
  const totalMs = Date.now() - startMs;
  const totals = writer.getCounts();

  const diff = computeDiff(repoRoot, runDir, writer.getIds());

  const report: RunReport = {
    header: {
      startedAt,
      finishedAt,
      mode: opts.mode,
      modulesRun: results.map((r) => r.module),
      repoRoot,
      durationMs: totalMs,
    },
    modules: results,
    totals,
    diff: {
      previousRun: diff.previousRun,
      fixedIds: diff.fixedIds,
      newIds: diff.newIds,
      unchangedIds: diff.unchangedIds,
    },
  };

  const reportPath = join(runDir, 'report.json');
  writeFileSync(reportPath, JSON.stringify(report, null, 2));

  const summary = renderSummary(report, writer.getAll(), diff);
  writeFileSync(join(runDir, 'summary.md'), summary);

  console.log(
    `[audit] done: ${totals.blocker} blocker / ${totals.major} major / ${totals.minor} minor / ${totals.info} info`,
  );
  console.log(`[audit] artifacts: ${runDir}`);

  return report;
}

function areaForModule(name: string): ModuleResult['area'] {
  switch (name) {
    case 'invariants':
      return 'invariants';
    case 'typecheck':
      return 'typecheck';
    case 'lint':
    case 'powershellLint':
      return 'lint';
    case 'build':
      return 'build';
    case 'contracts':
      return 'contracts';
    case 'plan':
      return 'plan';
    case 'services':
      return 'services';
    case 'smoke':
      return 'smoke';
    default:
      return 'invariants';
  }
}

// CLI entry --------------------------------------------------------------

function parseCli(argv: string[]): RunnerOptions {
  let mode: Mode = 'live';
  let onlyModule: string | undefined;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--static') mode = 'static';
    else if (a === '--live') mode = 'live';
    else if (a === '--hardware') mode = 'hardware';
    else if (a === '--module') onlyModule = argv[++i];
    else if (a === '--help' || a === '-h') {
      printHelp();
      process.exit(0);
    } else {
      console.error(`[audit] unknown arg: ${a}`);
      process.exit(2);
    }
  }
  return { mode, onlyModule };
}

function printHelp(): void {
  console.log(`Neiry audit runner

Usage:
  tsx audit/src/runner.ts [--static|--live|--hardware] [--module <name>]

Modes:
  --static    invariants + typecheck + lint + powershellLint + build + contracts + plan
  --live      (default) static + servicesUp + smokeSuite (no hardware)
  --hardware  live + e0/e1 lab gates (requires devices)

Options:
  --module <name>  Run only the named module (e.g. powershellLint)
  -h, --help       This help
`);
}

const isDirect = (() => {
  if (typeof process === 'undefined') return false;
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return resolve(argv1) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isDirect) {
  const opts = parseCli(process.argv);
  runAudit(opts)
    .then((r) => {
      const blockers = r.totals.blocker ?? 0;
      const majors = r.totals.major ?? 0;
      process.exit(blockers + majors > 0 ? 1 : 0);
    })
    .catch((e) => {
      console.error('[audit] fatal:', e);
      process.exit(2);
    });
}
