import { mkdir, writeFile } from 'node:fs/promises';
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
  private streamPackets = 0;
  private reconnects = 0;
  private alerts = 0;
  private recovered = 0;
  private stateTransitions = 0;
  private commandsObserved = 0;

  constructor(rootDir: string) {
    this.dir = rootDir;
  }

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  async onEvent(event: BridgeEvent): Promise<void> {
    this.events.push({
      ts: event.ts,
      type: event.type,
      deviceMac: event.deviceMac,
      payload: event.payload,
    });
    if (event.type === 'stream.packet') this.streamPackets += 1;
    if (event.type === 'device.disconnected') this.reconnects += 1;
    if (event.type === 'diag.alert') this.alerts += 1;
    if (event.type === 'diag.recovery') this.recovered += 1;
    if (event.type === 'diag.state') this.stateTransitions += 1;
    if (event.type === 'diag.command') this.commandsObserved += 1;

    const jsonPath = join(this.dir, 'runtime.jsonl');
    const line = JSON.stringify(event);
    await writeFile(jsonPath, `${line}\n`, { flag: 'a' });
  }

  async finalize(): Promise<{ jsonl: string; markdown: string }> {
    const endedAt = new Date();
    const mdPath = join(this.dir, 'summary.md');
    const md = [
      '# ESP32 Bridge Diagnostic Summary',
      '',
      `- startedAt: ${this.startedAt.toISOString()}`,
      `- endedAt: ${endedAt.toISOString()}`,
      `- totalEvents: ${this.events.length}`,
      `- streamPackets: ${this.streamPackets}`,
      `- reconnects: ${this.reconnects}`,
      `- alerts: ${this.alerts}`,
      `- recovered: ${this.recovered}`,
      `- stateTransitions: ${this.stateTransitions}`,
      `- commandsObserved: ${this.commandsObserved}`,
      '',
      '## Last events',
      ...this.events.slice(-15).map((e) => `- ${e.ts} ${e.type} ${e.deviceMac ?? ''}`.trim()),
      '',
    ].join('\n');
    await writeFile(mdPath, md, 'utf8');
    return {
      jsonl: join(this.dir, 'runtime.jsonl'),
      markdown: mdPath,
    };
  }
}
