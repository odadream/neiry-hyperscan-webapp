import type { Issue } from './types.js';

export interface CheckContext {
  repoRoot: string;
  runDir: string;
  rawDir: string;
  write: (issue: Issue) => boolean;
}
