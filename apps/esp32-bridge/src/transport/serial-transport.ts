import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { Socket } from 'node:net';
import type { BridgeCommand, BridgeEvent } from '../protocol.js';

const EEG_CHANNELS = ['O1', 'T3', 'T4', 'O2'];
const BINARY_PACKET_SIZE = 112;
const BINARY_MAGIC = 0xaa;

interface SerialTransportEvents {
  event: (event: BridgeEvent) => void;
  rawLine: (line: string) => void;
  error: (error: Error) => void;
}

type EventKey = keyof SerialTransportEvents;

export class SerialTransport {
  private readonly emitter = new EventEmitter();
  private readonly port: SerialPort | null = null;
  private readonly socket: Socket | null = null;
  private readonly isTcp: boolean;
  private buffer = Buffer.alloc(0);

  constructor(path: string, baudRate: number) {
    if (path.startsWith('tcp:')) {
      this.isTcp = true;
      const hostPort = path.slice(4);
      const [host, portStr] = hostPort.split(':');
      this.socket = new Socket();
      this.socket.on('error', (error: Error) => {
        this.emitter.emit('error', error);
      });
      this.socket.on('close', () => {
        this.emitter.emit('error', new Error('TCP socket closed unexpectedly'));
      });
      this.socket.on('data', (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.processBuffer();
      });
      this.socket.connect(Number(portStr), host ?? '127.0.0.1');
    } else {
      this.isTcp = false;
      this.port = new SerialPort({
        path,
        baudRate,
        autoOpen: false,
        highWaterMark: 256 * 1024,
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

      this.port.on('data', (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.processBuffer();
      });
    }
  }

  on<K extends EventKey>(event: K, listener: SerialTransportEvents[K]): void {
    this.emitter.on(event, listener);
  }

  async open(): Promise<void> {
    if (this.isTcp) {
      if (this.socket && !this.socket.connecting && this.socket.readyState === 'open') {
        return;
      }
      return new Promise<void>((resolve, reject) => {
        const onConnect = () => {
          cleanup();
          resolve();
        };
        const onError = (err: Error) => {
          cleanup();
          reject(err);
        };
        const cleanup = () => {
          this.socket?.off('connect', onConnect);
          this.socket?.off('error', onError);
        };
        this.socket?.once('connect', onConnect);
        this.socket?.once('error', onError);
      });
    }

    await new Promise<void>((resolve, reject) => {
      this.port!.open((error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.port!.set({ dtr: false, rts: false }, (error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (this.isTcp) {
      if (!this.socket || this.socket.destroyed) return;
      return new Promise<void>((resolve) => {
        this.socket!.end(() => resolve());
      });
    }
    if (!this.port || !this.port.isOpen) return;
    await new Promise<void>((resolve, reject) => {
      this.port!.close((error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  /**
   * G-D D-3: trigger an ESP32 hard reset by pulsing DTR.
   *
   * On Windows + ESP32-C5 USB Serial/JTAG the auto-reset circuit on the
   * dev kit grounds EN when DTR is asserted, causing
   * `rst:0x15 (USB_UART_HPSYS)` and a clean reboot. The pulse holds DTR
   * high for `pulseMs` (default 50 ms) and restores the production
   * `dtr=false / rts=false` afterwards. TCP-relay transports (used in
   * production via `serial-relay.py`) cannot drive DTR — calling
   * `pulseDtr()` over TCP rejects with a clear error so callers can
   * fall back to a software reset path.
   */
  async pulseDtr(pulseMs: number = 50): Promise<void> {
    if (this.isTcp) {
      throw new Error('pulseDtr unsupported over TCP relay; use direct serial');
    }
    if (!this.port || !this.port.isOpen) {
      throw new Error('Serial port closed; cannot pulse DTR');
    }
    await new Promise<void>((resolve, reject) => {
      this.port!.set({ dtr: true, rts: false }, (err: Error | null | undefined) => {
        if (err) reject(err);
        else resolve();
      });
    });
    await new Promise<void>((resolve) => setTimeout(resolve, Math.max(20, pulseMs)));
    await new Promise<void>((resolve, reject) => {
      this.port!.set({ dtr: false, rts: false }, (err: Error | null | undefined) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  async send(command: BridgeCommand): Promise<void> {
    const payload = `${JSON.stringify(command)}\n`;
    if (this.isTcp) {
      if (!this.socket || this.socket.destroyed || !this.socket.writable) {
        return Promise.reject(new Error('TCP socket destroyed'));
      }
      return new Promise<void>((resolve, reject) => {
        this.socket!.write(payload, (error: Error | null | undefined) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
    if (!this.port || !this.port.isOpen) {
      return Promise.reject(new Error('Serial port closed'));
    }
    return new Promise<void>((resolve, reject) => {
      this.port!.write(payload, (error: Error | null | undefined) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }

  private processBuffer(): void {
    while (this.buffer.length > 0) {
      // JSONL line
      if (this.buffer[0] === 0x7b /* '{' */ && this.buffer.length > 1 && this.buffer[1] === 0x22 /* '"' */) {
        const newlineIndex = this.buffer.indexOf('\n');
        if (newlineIndex === -1) return;
        const line = this.buffer.subarray(0, newlineIndex).toString('utf-8');
        this.buffer = this.buffer.subarray(newlineIndex + 1);
        this.handleJsonLine(line);
        continue;
      }

      // Binary packet
      if (this.buffer[0] === BINARY_MAGIC) {
        if (this.buffer.length < BINARY_PACKET_SIZE) return;
        const packet = this.buffer.subarray(0, BINARY_PACKET_SIZE);
        if (this.isValidBinaryPacket(packet)) {
          this.buffer = this.buffer.subarray(BINARY_PACKET_SIZE);
          this.handleBinaryPacket(packet);
          continue;
        }
        // Resync conservatively: shift by one byte and keep scanning.
        this.buffer = this.buffer.subarray(1);
        continue;
      }

      // Skip garbage until next valid start byte
      const nextMagic = this.buffer.indexOf(BINARY_MAGIC, 1);
      const nextBrace = this.buffer.indexOf(0x7b, 1);
      let nextValid = -1;
      if (nextMagic !== -1 && nextBrace !== -1) {
        nextValid = Math.min(nextMagic, nextBrace);
      } else if (nextMagic !== -1) {
        nextValid = nextMagic;
      } else if (nextBrace !== -1) {
        nextValid = nextBrace;
      }

      if (nextValid === -1) {
        this.buffer = Buffer.alloc(0);
        return;
      }
      this.buffer = this.buffer.subarray(nextValid);
    }
  }

  private handleJsonLine(line: string): void {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    this.emitter.emit('rawLine', trimmed);

    // Try parse as single JSON first
    try {
      const event = JSON.parse(trimmed) as BridgeEvent;
      this.emitter.emit('event', event);
      return;
    } catch {
      // fall through to split-by-nested-JSON recovery
    }

    // Firmware race condition: multiple JSON objects concatenated without newline.
    // Try to extract each top-level JSON object by bracket matching.
    const events: BridgeEvent[] = [];
    let depth = 0;
    let start = -1;
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i] === '{') {
        if (depth === 0) start = i;
        depth++;
      } else if (trimmed[i] === '}') {
        depth--;
        if (depth === 0 && start !== -1) {
          const candidate = trimmed.slice(start, i + 1);
          try {
            events.push(JSON.parse(candidate) as BridgeEvent);
          } catch {
            // ignore malformed nested candidate
          }
          start = -1;
        }
      }
    }

    if (events.length > 0) {
      for (const event of events) {
        this.emitter.emit('event', event);
      }
      return;
    }

    // Detect binary corruption: lines that contain null bytes or many control chars
    // are likely interleaved binary packet fragments, not genuine JSON errors.
    const nullBytes = (trimmed.match(/\0/g) ?? []).length;
    const controlChars = (trimmed.match(/[\x00-\x08\x0b-\x0c\x0e-\x1f]/g) ?? []).length;
    const isBinaryCorruption = nullBytes > 0 || controlChars > trimmed.length * 0.1;
    if (isBinaryCorruption) {
      this.emitter.emit('rawLine', `[binary-resync] ${trimmed.slice(0, 80)}`);
    } else {
      this.emitter.emit('error', new Error(`Invalid JSON from ESP32: ${trimmed}`));
    }
  }

  private isValidBinaryPacket(buf: Buffer): boolean {
    let checksum = 0;
    for (let i = 0; i < BINARY_PACKET_SIZE - 1; i++) {
      checksum ^= buf[i];
    }
    return checksum === buf[BINARY_PACKET_SIZE - 1];
  }

  private handleBinaryPacket(buf: Buffer): void {
    const macBytes = buf.subarray(1, 7);
    const mac = Array.from(macBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(':');
    const sequence = buf.readUInt32LE(7);
    const ts = buf.readUInt32LE(11);

    const frames: number[][] = [];
    for (let i = 0; i < 8; i++) {
      const frame: number[] = [];
      for (let ch = 0; ch < 4; ch++) {
        const offset = 15 + i * 12 + ch * 3;
        const raw = buf.readIntLE(offset, 3);
        frame.push(raw);
      }
      frames.push(frame);
    }

    const event: BridgeEvent = {
      type: 'stream.packet',
      ts: String(ts),
      deviceMac: mac,
      payload: {
        sequence,
        sampleRate: 250,
        frames,
      },
    };

    this.emitter.emit('event', event);
  }
}
