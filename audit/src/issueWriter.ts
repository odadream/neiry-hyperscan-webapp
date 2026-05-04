// Append-only JSONL writer with stable-id de-duplication.
//
// Modules can call `add()` many times without worrying about duplicates;
// the writer keeps a Set of seen ids per run and silently drops repeats.

import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { Issue, Severity } from './types.js';

export class IssueWriter {
  private readonly seen = new Set<string>();
  private readonly counts: Record<Severity, number> = {
    blocker: 0,
    major: 0,
    minor: 0,
    info: 0,
  };
  private readonly issues: Issue[] = [];

  constructor(private readonly outFile: string) {
    mkdirSync(dirname(outFile), { recursive: true });
    // Truncate / create empty so re-runs don't append to old file.
    writeFileSync(outFile, '');
  }

  /** Returns true if the issue was new and written. */
  add(issue: Issue): boolean {
    if (this.seen.has(issue.id)) return false;
    this.seen.add(issue.id);
    this.counts[issue.severity] += 1;
    this.issues.push(issue);
    appendFileSync(this.outFile, JSON.stringify(issue) + '\n');
    return true;
  }

  getCounts(): Record<Severity, number> {
    return { ...this.counts };
  }

  getAll(): Issue[] {
    return this.issues.slice();
  }

  getIds(): string[] {
    return Array.from(this.seen);
  }
}
