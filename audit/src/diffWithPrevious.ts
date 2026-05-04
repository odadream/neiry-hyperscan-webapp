// Find the immediately-previous audit run and compute id diffs.
//
// Audit runs land in `<repoRoot>/var/audit/run-<iso>/`. We pick the
// lexicographically-largest sibling that is older than the current run
// directory; ISO timestamps sort chronologically.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import type { Issue } from './types.js';

export interface DiffResult {
  previousRun?: string;
  fixedIds: string[];
  newIds: string[];
  unchangedIds: string[];
}

export function computeDiff(
  repoRoot: string,
  currentRunDir: string,
  currentIds: string[],
): DiffResult {
  const root = join(repoRoot, 'var', 'audit');
  const empty: DiffResult = { fixedIds: [], newIds: currentIds.slice(), unchangedIds: [] };
  if (!existsSync(root)) return empty;

  const currentBase = currentRunDir.split(/[\\/]/).pop() ?? '';
  const siblings = readdirSync(root).filter((name) => {
    if (!name.startsWith('run-')) return false;
    if (name === currentBase) return false;
    try {
      return statSync(join(root, name)).isDirectory();
    } catch {
      return false;
    }
  });
  if (siblings.length === 0) return empty;

  siblings.sort();
  const prev = siblings[siblings.length - 1];
  const prevIssues = join(root, prev, 'issues.jsonl');
  if (!existsSync(prevIssues)) return { previousRun: prev, ...empty };

  const prevIds = new Set<string>();
  for (const line of readFileSync(prevIssues, 'utf-8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const issue = JSON.parse(line) as Issue;
      if (issue.id) prevIds.add(issue.id);
    } catch {
      // skip malformed
    }
  }

  const current = new Set(currentIds);
  const fixed: string[] = [];
  const unchanged: string[] = [];
  for (const id of prevIds) {
    if (current.has(id)) unchanged.push(id);
    else fixed.push(id);
  }
  const fresh: string[] = [];
  for (const id of current) {
    if (!prevIds.has(id)) fresh.push(id);
  }

  return {
    previousRun: prev,
    fixedIds: fixed.sort(),
    newIds: fresh.sort(),
    unchangedIds: unchanged.sort(),
  };
}
