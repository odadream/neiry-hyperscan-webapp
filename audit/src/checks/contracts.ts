// Static symmetry checks between Dashboard protocol types, Gateway emitters,
// store handlers, and scoped commands vs command-executor routing.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import fg from 'fast-glob';

import type { CheckContext } from '../context.js';
import type { ModuleResult } from '../types.js';

const WIRE_PREFIXES =
  /^(device\.|td\.|sync\.|gateway\.|session\.|calibration\.|system\.|esp32\.|command\.|dsp\.)/;

const GATEWAY_EMITTER_FILES = [
  'apps/gateway/src/unifier.ts',
  'apps/gateway/src/health-reporter.ts',
  'apps/gateway/src/frame-assembler.ts',
  'apps/gateway/src/system-reboot.ts',
];

/** Device-scope actions handled in executeDevice (if/switch + sendDeviceCommand). */
const GW_DEVICE_ACTIONS = new Set(['connect', 'disconnect', 'start', 'stop', 'validate', 'bipolar.toggle']);

export async function runContracts(ctx: CheckContext): Promise<ModuleResult> {
  const t0 = Date.now();
  let n = 0;

  const sent = new Set<string>();
  for (const f of GATEWAY_EMITTER_FILES) {
    const full = join(ctx.repoRoot, f);
    try {
      const text = readFileSync(full, 'utf-8');
      extractBroadcastTypes(text, sent);
    } catch {
      /* missing file */
    }
  }

  const storeFiles = await fg('apps/dashboard/src/stores/*Store.ts', {
    cwd: ctx.repoRoot,
    ignore: ['**/node_modules/**'],
  });
  const handled = new Set<string>();
  for (const f of storeFiles) {
    const text = readFileSync(join(ctx.repoRoot, f), 'utf-8');
    extractStoreMessageCases(text, handled);
  }

  for (const t of sent) {
    if (!t.endsWith('.v1')) continue;
    if (handled.has(t)) continue;
    n += 1;
    ctx.write({
      id: `CON-sent-not-handled:${t}`,
      severity: 'major',
      area: 'contracts',
      message: `Gateway emits '${t}' but no dashboard store switch-case handles it — UI may ignore live data.`,
      suggestedFix: 'Add handleMessage branch in the appropriate store under apps/dashboard/src/stores/.',
    });
  }

  // --- Scoped commands: dashboard -> gateway executor ---
  const dashFiles = await fg('apps/dashboard/src/**/*.{ts,tsx}', {
    cwd: ctx.repoRoot,
    ignore: ['**/node_modules/**'],
  });
  const dashCommands = new Set<string>();
  for (const f of dashFiles) {
    const text = readFileSync(join(ctx.repoRoot, f), 'utf-8');
    extractDashboardCommands(text, dashCommands);
  }

  const executorPath = join(ctx.repoRoot, 'apps/gateway/src/command-executor.ts');
  const execSrc = readFileSync(executorPath, 'utf-8');
  const gwGlobal = extractSwitchCasesInMethod(execSrc, 'private async executeGlobal');
  const gwSession = new Set(['start', 'stop']);
  const gwCal = new Set(['start']);
  const gwSys = new Set(['reboot']);

  for (const key of dashCommands) {
    const [scope, action] = key.split(':');
    if (!scope || !action) continue;
    let ok = false;
    if (scope === 'global' && gwGlobal.has(action)) ok = true;
    if (scope === 'device' && GW_DEVICE_ACTIONS.has(action)) ok = true;
    if (scope === 'session' && gwSession.has(action)) ok = true;
    if (scope === 'calibration' && gwCal.has(action)) ok = true;
    if (scope === 'system' && gwSys.has(action)) ok = true;
    if (ok) continue;
    n += 1;
    ctx.write({
      id: `CON-cmd-no-handler:${key}`,
      severity: 'major',
      area: 'contracts',
      file: 'apps/gateway/src/command-executor.ts',
      message: `Dashboard sends command scope='${scope}' action='${action}' but no matching switch arm was found in CommandExecutor.`,
      suggestedFix: 'Implement routing in execute* or remove the dead button from the dashboard.',
    });
  }

  return {
    module: 'contracts',
    area: 'contracts',
    durationMs: Date.now() - t0,
    exitCode: n > 0 ? 1 : 0,
    issueCount: n,
    notes: [
      `gateway emits: ${sent.size}, stores handle: ${handled.size}, dashboard commands: ${dashCommands.size}`,
    ],
  };
}

function extractBroadcastTypes(src: string, into: Set<string>): void {
  const patterns = [
    /\.broadcast\(\{[\s\S]*?type:\s*'([^']+)'/g,
    /\.sendTo\([^,]+,\s*\{[\s\S]*?type:\s*'([^']+)'/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      into.add(m[1]);
    }
  }
}

function extractStoreMessageCases(src: string, into: Set<string>): void {
  if (!src.includes('handleMessage')) return;
  const re = /case\s+'([^']+)':/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (m[1] === 'default') continue;
    into.add(m[1]);
  }
}

function extractSwitchCasesInMethod(src: string, methodSig: string): Set<string> {
  const out = new Set<string>();
  const i = src.indexOf(methodSig);
  if (i < 0) return out;
  const rest = src.slice(i);
  const switchIdx = rest.indexOf('switch');
  if (switchIdx < 0) return out;
  const brace = rest.indexOf('{', switchIdx);
  if (brace < 0) return out;
  let depth = 0;
  let end = -1;
  for (let j = brace; j < rest.length; j++) {
    const c = rest[j];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        end = j;
        break;
      }
    }
  }
  if (end < 0) return out;
  const block = rest.slice(brace, end + 1);
  const re = /case\s+'([^']+)':/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    if (m[1] !== 'default') out.add(m[1]);
  }
  return out;
}

function extractDashboardCommands(src: string, into: Set<string>): void {
  // Multi-line object literals: scope ... action within ~400 chars window.
  const re = /type:\s*'command'[\s\S]{0,400}?scope:\s*'([^']+)'[\s\S]{0,400}?action:\s*'([^']+)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    into.add(`${m[1]}:${m[2]}`);
  }
  // GlobalControlsBar style: send({ type: 'command', scope: 'global', action: 'scan', ...})
  const re2 = /type:\s*'command'[\s\S]{0,120}?scope:\s*'([^']+)'[\s\S]{0,120}?action:\s*'([^']+)'/g;
  while ((m = re2.exec(src)) !== null) {
    into.add(`${m[1]}:${m[2]}`);
  }
}
