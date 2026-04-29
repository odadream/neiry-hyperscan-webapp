import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';
import type { BridgeCommand, BridgeEvent } from '../protocol.js';

interface SerialTransportEvents {
  event: (event: BridgeEvent) => void;
  rawLine: (line: string) => void;
  error: (error: Error) => void;
}

type EventKey = keyof SerialTransportEvents;

export class SerialTransport {
  private readonly emitter = new EventEmitter();
  private readonly port: SerialPort;
  private parser: ReadlineParser | null = null;

  constructor(path: string, baudRate: number) {
    this.port = new SerialPort({
      path,
      baudRate,
      autoOpen: false,
    });

    this.port.on('error', (error: Error) => {
      this.emitter.emit('error', error);
    });

    this.port.on('close', () => {
      this.emitter.emit('error', new Error('Serial port closed unexpectedly'));
    });

    this.port.on('disconnect', (error: Error | null) => {
      this.emitter.emit('error', error ?? new Error('Serial port disconnected'));
    });
  }

  on<K extends EventKey>(event: K, listener: SerialTransportEvents[K]): void {
    this.emitter.on(event, listener);
  }

  async open(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.port.open((error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.port.set({ dtr: true, rts: true }, (error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });

    this.parser = this.port.pipe(new ReadlineParser({ delimiter: '\r\n' }));
    this.parser.on('data', (line: string) => {
      const trimmed = line.trim();
      if (trimmed.length === 0) return;
      this.emitter.emit('rawLine', trimmed);
      try {
        const event = JSON.parse(trimmed) as BridgeEvent;
        if (
          event.type === 'diag.state' ||
          event.type === 'diag.tick' ||
          event.type === 'diag.alert' ||
          event.type === 'diag.recovery' ||
          event.type === 'stream.packet' ||
          event.type === 'error'
        ) {
          // #region agent log
          fetch('http://127.0.0.1:7341/ingest/0b9fd609-aefc-4392-bf5a-14b751f3dafd', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '435fd0' },
            body: JSON.stringify({
              sessionId: '435fd0',
              runId: 'connect-debug-pre',
              hypothesisId: 'H2',
              location: 'serial-transport.ts:onEvent',
              message: 'rx bridge event',
              data: {
                eventType: event.type,
                deviceMac: event.deviceMac ?? null,
                payloadState: event.payload?.state ?? null,
                servicesReady: (event.payload as { servicesReady?: boolean } | undefined)?.servicesReady ?? null,
                diagCode: (event.payload as { code?: string } | undefined)?.code ?? null,
              },
              timestamp: Date.now(),
            }),
          }).catch(() => {});
          // #endregion
        }
        this.emitter.emit('event', event);
      } catch {
        // #region agent log
        fetch('http://127.0.0.1:7341/ingest/0b9fd609-aefc-4392-bf5a-14b751f3dafd', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '435fd0' },
          body: JSON.stringify({
            sessionId: '435fd0',
            runId: 'connect-debug-pre',
            hypothesisId: 'H5',
            location: 'serial-transport.ts:parse',
            message: 'invalid JSON from ESP32',
            data: { sample: trimmed.slice(0, 160) },
            timestamp: Date.now(),
          }),
        }).catch(() => {});
        // #endregion
        this.emitter.emit('error', new Error(`Invalid JSON from ESP32: ${trimmed}`));
      }
    });
  }

  async close(): Promise<void> {
    if (this.parser) {
      this.parser.destroy();
      this.parser = null;
    }
    if (!this.port.isOpen) return;
    await new Promise<void>((resolve, reject) => {
      this.port.close((error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  async send(command: BridgeCommand): Promise<void> {
    if (command.type === 'device.connect' || command.type === 'stream.start') {
      // #region agent log
      fetch('http://127.0.0.1:7341/ingest/0b9fd609-aefc-4392-bf5a-14b751f3dafd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Debug-Session-Id': '435fd0' },
        body: JSON.stringify({
          sessionId: '435fd0',
          runId: 'connect-debug-pre',
          hypothesisId: 'H3',
          location: 'serial-transport.ts:send',
          message: 'tx control command',
          data: { type: command.type, deviceMac: command.deviceMac ?? null, id: command.id },
          timestamp: Date.now(),
        }),
      }).catch(() => {});
      // #endregion
    }
    const payload = `${JSON.stringify(command)}\n`;
    await new Promise<void>((resolve, reject) => {
      this.port.write(payload, (error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}
