import { mkdir, writeFile } from 'node:fs/promises';
import { createWriteStream, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import type { BridgeEvent } from '../protocol.js';

interface Snapshot {
  ts: string;
  type: string;
  deviceMac?: string;
  payload?: Record<string, unknown>;
}

export class DiagnosticsReporter {
  private readonly dir: string;
  private readonly startedAt = new Date();
  private readonly events: Snapshot[] = [];
  private stream: WriteStream | null = null;
  private streamPackets = 0;
  private reconnects = 0;
  private alerts = 0;
  private recovered = 0;
  private stateTransitions = 0;
  private commandsObserved = 0;
  private firstConnectedAt: Date | null = null;
  private firstStreamPacketAt: Date | null = null;
  private maxSilenceMs = 0;

  constructor(rootDir: string) {
    this.dir = rootDir;
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const jsonPath = join(this.dir, 'runtime.jsonl');
    this.stream = createWriteStream(jsonPath, { flags: 'a', highWaterMark: 64 * 1024 });
    const rid = process.env.NEIRY_RUN_ID?.trim();
    if (rid && this.stream.writable) {
      this.stream.write(JSON.stringify({ _meta: true, runId: rid, ts: new Date().toISOString() }) + '\n');
    }
  }

  async onEvent(event: BridgeEvent): Promise<void> {
    this.events.push({
      ts: event.ts,
      type: event.type,
      deviceMac: event.deviceMac,
      payload: event.payload,
    });
    if (event.type === 'stream.packet') {
      this.streamPackets += 1;
      if (this.firstStreamPacketAt === null) this.firstStreamPacketAt = new Date();
    }
    if (event.type === 'device.connected' && this.firstConnectedAt === null) {
      this.firstConnectedAt = new Date();
    }
    if (event.type === 'device.disconnected') this.reconnects += 1;
    if (event.type === 'diag.alert') this.alerts += 1;
    if (event.type === 'diag.recovery') this.recovered += 1;
    if (event.type === 'diag.state') this.stateTransitions += 1;
    if (event.type === 'diag.command') this.commandsObserved += 1;
    if (event.type === 'diag.tick') {
      const silence = typeof event.payload?.silenceMs === 'number' ? (event.payload.silenceMs as number) : 0;
      if (silence > this.maxSilenceMs) this.maxSilenceMs = silence;
    }

    if (this.stream && this.stream.writable) {
      const rid = process.env.NEIRY_RUN_ID?.trim();
      const line = rid ? { runId: rid, ...event } : event;
      this.stream.write(JSON.stringify(line) + '\n');
    }
  }

  async finalize(): Promise<{ jsonl: string; markdown: string; pass: boolean }> {
    const endedAt = new Date();
    const durationSec = (endedAt.getTime() - this.startedAt.getTime()) / 1000;

    // Acceptance thresholds
    const connectedSlaMs = this.firstConnectedAt
      ? this.firstConnectedAt.getTime() - this.startedAt.getTime()
      : Number.MAX_SAFE_INTEGER;
    const streamSlaMs = this.firstStreamPacketAt
      ? this.firstStreamPacketAt.getTime() - this.startedAt.getTime()
      : Number.MAX_SAFE_INTEGER;

    const connectedWithinSla = connectedSlaMs < 30_000;
    const streamWithinSla = streamSlaMs < 45_000;
    const silenceOk = this.maxSilenceMs < 4000;
    const reconnectsOk = this.reconnects <= 2;
    const alertsOk = this.alerts <= 5;
    const hasStream = this.streamPackets > 0;

    const pass = connectedWithinSla && streamWithinSla && silenceOk && reconnectsOk && alertsOk && hasStream;

    const mdPath = join(this.dir, 'summary.md');
    const md = [
      '# ESP32 Bridge Diagnostic Summary',
      '',
      `- startedAt: ${this.startedAt.toISOString()}`,
      `- endedAt: ${endedAt.toISOString()}`,
      `- durationSec: ${durationSec.toFixed(1)}`,
      `- totalEvents: ${this.events.length}`,
      `- streamPackets: ${this.streamPackets}`,
      `- reconnects: ${this.reconnects}`,
      `- alerts: ${this.alerts}`,
      `- recovered: ${this.recovered}`,
      `- stateTransitions: ${this.stateTransitions}`,
      `- commandsObserved: ${this.commandsObserved}`,
      '',
      '## Acceptance Gates',
      `- connectedWithinSla (<30s): ${connectedWithinSla ? 'PASS' : 'FAIL'} (${(connectedSlaMs / 1000).toFixed(1)}s)`,
      `- streamStartedWithinSla (<45s): ${streamWithinSla ? 'PASS' : 'FAIL'} (${(streamSlaMs / 1000).toFixed(1)}s)`,
      `- maxSilenceMs (<4000ms): ${silenceOk ? 'PASS' : 'FAIL'} (${this.maxSilenceMs}ms)`,
      `- reconnects (≤2): ${reconnectsOk ? 'PASS' : 'FAIL'} (${this.reconnects})`,
      `- alerts (≤5): ${alertsOk ? 'PASS' : 'FAIL'} (${this.alerts})`,
      `- hasStream: ${hasStream ? 'PASS' : 'FAIL'}`,
      '',
      `## OVERALL: ${pass ? 'PASS ✅' : 'FAIL ❌'}`,
      '',
      '## Last events',
      ...this.events.slice(-15).map((e) => `- ${e.ts} ${e.type} ${e.deviceMac ?? ''}`.trim()),
      '',
    ].join('\n');
    await writeFile(mdPath, md, 'utf8');
    if (this.stream) {
      this.stream.end();
      await new Promise<void>((resolve) => this.stream?.on('finish', resolve));
    }
    return {
      jsonl: join(this.dir, 'runtime.jsonl'),
      markdown: mdPath,
      pass,
    };
  }
}
