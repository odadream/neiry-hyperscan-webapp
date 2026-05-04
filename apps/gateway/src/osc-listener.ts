// OSC UDP listener — parses bandpower, battery, sync messages (port from env, default 7002).

import { createSocket, type RemoteInfo } from 'dgram';

export interface OSCMessage {
  address: string;
  args: (number | string | Uint8Array)[];
}

export type OSCMessageCallback = (msg: OSCMessage) => void;

/** Optional hooks around one UDP datagram (one OSC bundle or single msg). */
export interface OSCListenerHooks {
  onBatchStart?: () => void;
  onBatchEnd?: () => void;
}

export class OSCListener {
  private socket = createSocket('udp4');
  private running = false;
  private datagramCount = 0;
  private lastDatagramAt = 0;

  constructor(
    private port: number,
    private onMessage: OSCMessageCallback,
    private hooks?: OSCListenerHooks,
  ) {}

  start(): void {
    this.running = true;
    this.socket.on('message', (buf: Buffer, _rinfo: RemoteInfo) => {
      try {
        this.datagramCount += 1;
        this.lastDatagramAt = Date.now();
        this.hooks?.onBatchStart?.();
        for (const msg of this.parseAll(buf)) {
          this.onMessage(msg);
        }
        this.hooks?.onBatchEnd?.();
      } catch (err) {
        console.error('[OSC] Parse error:', err);
      }
    });
    this.socket.bind(this.port, '127.0.0.1', () => {
      console.log(`[OSC] Listening on 127.0.0.1:${this.port}`);
    });
  }

  stop(): void {
    this.running = false;
    this.socket.close();
  }

  /** UDP ingress stats for gateway.health.v1 (one count per OSC datagram). */
  getIngressStats(): {
    datagrams: number;
    lastDatagramMs: number | null;
    silenceMs: number | null;
  } {
    const last = this.lastDatagramAt === 0 ? null : this.lastDatagramAt;
    const silenceMs = last === null ? null : Date.now() - last;
    return {
      datagrams: this.datagramCount,
      lastDatagramMs: last,
      silenceMs,
    };
  }

  /** Parse one datagram: a single OSC message, or every message inside an OSC bundle. */
  private parseAll(buf: Buffer): OSCMessage[] {
    if (buf.subarray(0, 8).toString() === '#bundle\0') {
      let offset = 16; // skip #bundle\0 + timetag
      const messages: OSCMessage[] = [];
      while (offset < buf.length) {
        if (offset + 4 > buf.length) break;
        const size = buf.readInt32BE(offset);
        offset += 4;
        if (size < 0 || offset + size > buf.length) break;
        const msg = this.parseMessage(buf.subarray(offset, offset + size));
        if (msg) messages.push(msg);
        offset += size;
      }
      return messages;
    }

    const one = this.parseMessage(buf);
    return one ? [one] : [];
  }

  private parseMessage(buf: Buffer): OSCMessage | null {
    let offset = 0;

    // Address pattern (null-padded)
    const addrEnd = this.findNull(buf, offset);
    if (addrEnd < 0) return null;
    const address = buf.subarray(offset, addrEnd).toString('utf-8');
    offset = addrEnd + 1;
    offset = this.align4(offset);

    // Type tag string (starts with ,)
    if (buf[offset] !== 0x2c) return null;
    const tagEnd = this.findNull(buf, offset);
    if (tagEnd < 0) return null;
    const typeTag = buf.subarray(offset + 1, tagEnd).toString('utf-8');
    offset = tagEnd + 1;
    offset = this.align4(offset);

    const args: (number | string | Uint8Array)[] = [];
    for (const tag of typeTag) {
      switch (tag) {
        case 'f': {
          if (offset + 4 > buf.length) return null;
          args.push(buf.readFloatBE(offset));
          offset += 4;
          break;
        }
        case 'i': {
          if (offset + 4 > buf.length) return null;
          args.push(buf.readInt32BE(offset));
          offset += 4;
          break;
        }
        case 'd': {
          if (offset + 8 > buf.length) return null;
          args.push(buf.readDoubleBE(offset));
          offset += 8;
          break;
        }
        case 's': {
          const strEnd = this.findNull(buf, offset);
          if (strEnd < 0) return null;
          args.push(buf.subarray(offset, strEnd).toString('utf-8'));
          offset = strEnd + 1;
          offset = this.align4(offset);
          break;
        }
        case 'b': {
          if (offset + 4 > buf.length) return null;
          const size = buf.readInt32BE(offset);
          offset += 4;
          if (offset + size > buf.length) return null;
          args.push(new Uint8Array(buf.subarray(offset, offset + size)));
          offset += size;
          offset = this.align4(offset);
          break;
        }
        default:
          // Unknown type, skip
          break;
      }
    }

    return { address, args };
  }

  private findNull(buf: Buffer, start: number): number {
    for (let i = start; i < buf.length; i++) {
      if (buf[i] === 0) return i;
    }
    return -1;
  }

  private align4(n: number): number {
    return Math.ceil(n / 4) * 4;
  }
}
