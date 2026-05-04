// CycleRecorder — single sink for the debug cycle (cold-start-shutdown).
//
// Activated when NEIRY_RUN_ID is set (start-services.ps1 / cycle-begin.ps1).
// Writes one append-only JSONL file at:
//   <NEIRY_CYCLE_DIR>/ui.jsonl
//
// Inputs:
//   - WS messages of type 'ui.event.v1' from any client (see websocket-server
//     route in handleCommand). Dashboard emits these for command lifecycle,
//     step markers and operator notes.
//   - Internal hooks: command.ack from Unifier (latencyMs computed via id
//     from the dashboard's `command.dispatched` event already on disk).
//
// Schema (one line per record):
//   { ts, runId, source, kind, step?, data }
//
// Where:
//   source: 'dashboard' | 'gateway' | 'operator' | 'orchestrator' | 'cli'
//   kind:   'cycle.start' | 'cycle.end' | 'step.enter' | 'operator.note'
//         | 'command.dispatched' | 'command.ack' | 'command.timeout'
//         | 'note' | 'info' | 'warn' | 'error'

import { mkdir, open, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import type { WSMessage } from './websocket-server.js';

export interface CycleRecord {
  ts: number;
  runId: string;
  source: 'dashboard' | 'gateway' | 'operator' | 'orchestrator' | 'cli' | 'bridge';
  kind: string;
  step?: string;
  data?: Record<string, unknown>;
}

export interface CycleRecorderOptions {
  /** When set, used as cycle dir directly. Otherwise <repoRoot>/var/logs/cycle/<runId>. */
  cycleDir?: string;
  /** Repo root for default cycle dir resolution. */
  repoRoot?: string;
}

export class CycleRecorder {
  private readonly runId: string;
  private readonly cycleDir: string;
  private logHandle: FileHandle | null = null;
  private logPath: string | null = null;

  constructor(runId: string, opts: CycleRecorderOptions = {}) {
    this.runId = runId;
    if (opts.cycleDir) {
      this.cycleDir = opts.cycleDir;
    } else {
      const root = opts.repoRoot ?? process.cwd();
      this.cycleDir = join(root, 'var', 'logs', 'cycle', runId);
    }
  }

  static fromEnv(): CycleRecorder | null {
    const runId = process.env.NEIRY_RUN_ID?.trim();
    if (!runId) return null;
    const dir = process.env.NEIRY_CYCLE_DIR?.trim();
    return new CycleRecorder(runId, dir ? { cycleDir: dir } : {});
  }

  getRunId(): string {
    return this.runId;
  }

  getLogPath(): string | null {
    return this.logPath;
  }

  async start(): Promise<void> {
    const abs = resolve(this.cycleDir);
    await mkdir(abs, { recursive: true });
    this.logPath = join(abs, 'ui.jsonl');
    this.logHandle = await open(this.logPath, 'a');
    await this.write({
      ts: Date.now(),
      runId: this.runId,
      source: 'gateway',
      kind: 'cycle.start',
      data: {
        pid: process.pid,
        cwd: process.cwd(),
        node: process.version,
      },
    });
    console.log(`[CycleRecorder] started runId=${this.runId} log=${this.logPath}`);
  }

  async stop(): Promise<void> {
    if (this.logHandle) {
      await this.write({
        ts: Date.now(),
        runId: this.runId,
        source: 'gateway',
        kind: 'cycle.end',
        data: { reason: 'gateway-shutdown' },
      });
      try {
        await this.logHandle.close();
      } catch (err) {
        console.error('[CycleRecorder] close error:', err);
      }
      this.logHandle = null;
    }
  }

  /** Append a record (already in cycle schema). */
  async write(record: CycleRecord): Promise<void> {
    if (!this.logHandle) return;
    try {
      await this.logHandle.write(JSON.stringify(record) + '\n');
    } catch (err) {
      console.error('[CycleRecorder] write error:', err);
    }
  }

  /** Accept a WS message of type 'ui.event.v1' from a dashboard client. */
  async ingestUiEvent(msg: WSMessage): Promise<void> {
    if (!this.logHandle) return;
    if (msg.type !== 'ui.event.v1') return;
    const m = msg as Record<string, unknown>;
    const kind = typeof m.kind === 'string' ? m.kind : 'unknown';
    const ts = typeof m.ts === 'number' ? m.ts : Date.now();
    const step = typeof m.step === 'string' ? m.step : undefined;
    const data = m.data && typeof m.data === 'object' ? (m.data as Record<string, unknown>) : undefined;
    await this.write({
      ts,
      runId: this.runId,
      source: 'dashboard',
      kind,
      step,
      data,
    });
  }

  /**
   * Stamp a server-side command.ack (broadcast by Unifier). Called right after
   * the broadcast so the recorder can later compute latencyMs by joining on
   * `id` against the dashboard's command.dispatched event.
   */
  async stampCommandAck(opts: {
    id?: string;
    scope?: string;
    action?: string;
    status?: string;
    message?: string;
  }): Promise<void> {
    if (!this.logHandle) return;
    if (!opts.id) return;
    await this.write({
      ts: Date.now(),
      runId: this.runId,
      source: 'gateway',
      kind: 'command.ack',
      data: {
        id: opts.id,
        scope: opts.scope,
        action: opts.action,
        status: opts.status,
        message: opts.message,
      },
    });
  }
}
