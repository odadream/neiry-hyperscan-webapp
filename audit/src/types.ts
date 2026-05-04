// Core shared types for the auditor.

export type Severity = 'blocker' | 'major' | 'minor' | 'info';

export type Area =
  | 'invariants'
  | 'typecheck'
  | 'lint'
  | 'build'
  | 'contracts'
  | 'plan'
  | 'services'
  | 'smoke';

/**
 * Normalised issue record. `id` is stable across runs (so diffs are
 * meaningful); `repro` should be a copy-pasteable command that surfaces
 * the same finding manually.
 */
export interface Issue {
  /** Stable identifier within a run; used for diffing. */
  id: string;
  severity: Severity;
  area: Area;
  /** Path relative to repo root (forward slashes). */
  file?: string;
  line?: number;
  column?: number;
  message: string;
  /** Short human-readable hint of how to fix. */
  suggestedFix?: string;
  /** Anchor to docs that define the rule (e.g. AGENTS.md section). */
  planRef?: string;
  /** Copy-pasteable command that reproduces the finding. */
  repro?: string;
  /** Free-form metadata (counts, raw match, etc). */
  meta?: Record<string, unknown>;
}

export interface ModuleResult {
  module: string;
  area: Area;
  durationMs: number;
  /** Process-style exit code: 0 ok, non-zero = the module itself failed. */
  exitCode: number;
  /** Number of issues emitted by this module in this run. */
  issueCount: number;
  /** Optional human notes shown in the summary. */
  notes?: string[];
}

export interface RunHeader {
  startedAt: string;
  finishedAt?: string;
  mode: 'static' | 'live' | 'hardware';
  modulesRun: string[];
  repoRoot: string;
  durationMs?: number;
}

export interface RunReport {
  header: RunHeader;
  modules: ModuleResult[];
  totals: Record<Severity, number>;
  diff?: {
    previousRun?: string;
    fixedIds: string[];
    newIds: string[];
    unchangedIds: string[];
  };
}
