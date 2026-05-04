#!/usr/bin/env node
// Self-test: run invariants against synthetic fake-repo fixtures.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Issue } from '../src/types.js';
import { IssueWriter } from '../src/issueWriter.js';
import { runInvariants } from '../src/checks/invariants.js';

async function main(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const fakeRoot = join(here, 'fixtures', 'fake-repo');
  const tmp = join(here, 'fixtures', '_selftest-out');
  mkdirSync(tmp, { recursive: true });
  const issuesFile = join(tmp, 'issues.jsonl');
  const writer = new IssueWriter(issuesFile);

  const ctx = {
    repoRoot: fakeRoot,
    runDir: tmp,
    rawDir: tmp,
    write: (i: Issue) => writer.add(i),
  };

  await runInvariants(ctx);
  const ids = writer.getIds();
  const required = [
    'INV-abs-win-path:',
    'INV-zustand-fresh-literal:',
    'INV-ps-set-env:',
    'INV-cli-core-import:',
    'INV-ws-localhost-literal:',
  ];
  const missing = required.filter((prefix) => !ids.some((id) => id.startsWith(prefix)));
  if (missing.length > 0) {
    console.error('[selftest] FAIL missing issue prefixes:', missing);
    console.error('[selftest] got:', ids);
    process.exit(1);
  }
  console.log('[selftest] OK invariants fixture coverage:', ids.length, 'issues');
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
