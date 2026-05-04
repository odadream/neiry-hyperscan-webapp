// Render `issues.jsonl` + run metadata into a human-readable summary.md.
//
// Top-5 fixes are ranked by severity weight × frequency. Frequency uses
// the `area` of an issue as a proxy for blast radius (one bug class is
// usually the same root cause).

import type { DiffResult } from './diffWithPrevious.js';
import type { Issue, ModuleResult, RunReport, Severity } from './types.js';

const SEV_WEIGHT: Record<Severity, number> = {
  blocker: 1000,
  major: 100,
  minor: 10,
  info: 1,
};

const SEV_ORDER: Severity[] = ['blocker', 'major', 'minor', 'info'];

export function renderSummary(
  report: RunReport,
  issues: Issue[],
  diff: DiffResult,
): string {
  const { header, modules, totals } = report;
  const lines: string[] = [];

  const elapsedSec = ((header.durationMs ?? 0) / 1000).toFixed(1);
  lines.push(`# Audit run ${header.startedAt} (mode: ${header.mode})`);
  lines.push('');
  lines.push(
    `Duration: ${elapsedSec}s · ${totals.blocker} blocker · ${totals.major} major · ${totals.minor} minor · ${totals.info} info`,
  );
  lines.push('');

  if (totals.blocker === 0 && totals.major === 0) {
    lines.push('Status: PRODUCTION-READY (no blocker / major issues).');
  } else {
    lines.push('Status: NOT production-ready — fix blocker / major before release.');
  }
  lines.push('');

  // Diff vs previous run
  if (diff.previousRun) {
    lines.push(`## Diff vs ${diff.previousRun}`);
    lines.push('');
    lines.push(`- Fixed:     ${diff.fixedIds.length}`);
    lines.push(`- New:       ${diff.newIds.length}`);
    lines.push(`- Unchanged: ${diff.unchangedIds.length}`);
    lines.push('');
    if (diff.fixedIds.length > 0) {
      lines.push('Fixed since previous run:');
      for (const id of diff.fixedIds.slice(0, 20)) {
        lines.push(`- ${id}`);
      }
      if (diff.fixedIds.length > 20) {
        lines.push(`- (+${diff.fixedIds.length - 20} more)`);
      }
      lines.push('');
    }
    if (diff.newIds.length > 0) {
      lines.push('New since previous run:');
      for (const id of diff.newIds.slice(0, 20)) {
        lines.push(`- ${id}`);
      }
      if (diff.newIds.length > 20) {
        lines.push(`- (+${diff.newIds.length - 20} more)`);
      }
      lines.push('');
    }
  }

  // Top-5
  const ranked = rankIssues(issues);
  if (ranked.length > 0) {
    lines.push('## Top fixes (severity × frequency × radius)');
    lines.push('');
    for (let i = 0; i < Math.min(5, ranked.length); i++) {
      const it = ranked[i];
      const loc = it.file ? ` (${it.file}${it.line != null ? `:${it.line}` : ''})` : '';
      lines.push(`${i + 1}. [${it.severity}] **${it.id}** — ${it.message}${loc}`);
      if (it.suggestedFix) {
        lines.push(`   - Fix: ${it.suggestedFix}`);
      }
      if (it.repro) {
        lines.push(`   - Repro: \`${it.repro}\``);
      }
    }
    lines.push('');
  }

  // Per-area sections
  for (const sev of SEV_ORDER) {
    const filtered = issues.filter((i) => i.severity === sev);
    if (filtered.length === 0) continue;
    lines.push(`## ${sev} (${filtered.length})`);
    lines.push('');
    const byArea = groupBy(filtered, (i) => i.area);
    for (const [area, items] of byArea) {
      lines.push(`### ${area} (${items.length})`);
      lines.push('');
      for (const it of items) {
        const loc = it.file ? ` (${it.file}${it.line != null ? `:${it.line}` : ''})` : '';
        lines.push(`- **${it.id}** — ${it.message}${loc}`);
        if (it.suggestedFix) lines.push(`  - Fix: ${it.suggestedFix}`);
        if (it.planRef) lines.push(`  - Ref: ${it.planRef}`);
      }
      lines.push('');
    }
  }

  // Module timing table
  lines.push('## Module run summary');
  lines.push('');
  for (const m of modules) {
    const tag = m.exitCode === 0 ? 'OK' : `EXIT ${m.exitCode}`;
    lines.push(
      `- ${m.module} (${m.area}): ${(m.durationMs / 1000).toFixed(1)}s · ${m.issueCount} issues · ${tag}`,
    );
    if (m.notes) {
      for (const n of m.notes) lines.push(`  - ${n}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

function rankIssues(issues: Issue[]): Issue[] {
  // weight = severity weight. We then bucket by `${area}|${id}` so that
  // mass-produced findings (e.g. 30 typecheck errors in one file) get
  // boosted by repetition without drowning the top-5 in noise.
  const groups = new Map<string, { items: Issue[]; weight: number }>();
  for (const it of issues) {
    const key = `${it.area}|${it.id}`;
    const cur = groups.get(key);
    if (cur) {
      cur.items.push(it);
      cur.weight += SEV_WEIGHT[it.severity];
    } else {
      groups.set(key, { items: [it], weight: SEV_WEIGHT[it.severity] });
    }
  }
  const reps: Issue[] = [];
  for (const { items, weight } of groups.values()) {
    const rep = items[0];
    reps.push({ ...rep, meta: { ...(rep.meta ?? {}), groupWeight: weight, groupCount: items.length } });
  }
  reps.sort((a, b) => {
    const wa = (a.meta?.groupWeight as number) ?? 0;
    const wb = (b.meta?.groupWeight as number) ?? 0;
    return wb - wa;
  });
  return reps;
}

function groupBy<T, K>(arr: T[], key: (t: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of arr) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

export { ModuleResult };
