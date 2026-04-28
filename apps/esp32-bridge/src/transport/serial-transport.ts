import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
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
  private rxBuffer = '';

  constructor(path: string, baudRate: number) {
    this.port = new SerialPort({
      path,
      baudRate,
      autoOpen: false,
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

    this.port.on('data', (chunk: Buffer<ArrayBufferLike>) => {
      this.handleData(chunk.toString('utf8'));
    });

    this.port.on('error', (error: Error) => {
      this.emitter.emit('error', error);
    });
  }

  async close(): Promise<void> {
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

  private handleData(chunk: string): void {
    this.rxBuffer += chunk;
    const lines = this.rxBuffer.split('\n');
    this.rxBuffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      this.emitter.emit('rawLine', trimmed);
      try {
        const event = JSON.parse(trimmed) as BridgeEvent;
        this.emitter.emit('event', event);
      } catch {
        this.emitter.emit('error', new Error(`Invalid JSON from ESP32: ${trimmed}`));
      }
    }
  }
}
