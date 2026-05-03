// WebSocket server — broadcasts unified state to all connected dashboard clients.

import { WebSocketServer, WebSocket } from 'ws';

export interface WSMessage {
  type: string;
  [key: string]: unknown;
}

export interface BridgeEventMessage extends WSMessage {
  type: 'esp32.event';
  event: WSMessage;
}

/** G-A.5: per-socket TCP buffer cap (was 100 MB). Backpressure pauses drain, not silent growth. */
const MAX_BUFFERED_AMOUNT_BYTES = 4 * 1024 * 1024;

/**
 * G-A.5: max queued non-P1 JSON payloads per client. Oldest dropped on overflow
 * (slow consumer); td.frame.v1 uses replace policy, not this FIFO.
 */
const OUTBOUND_FIFO_MAX = 512;

const HEARTBEAT_INTERVAL_MS = 30000;
const HEARTBEAT_TIMEOUT_MS = 60000; // 60s — don't kill slow-starting clients

function isP1Replaceable(msg: WSMessage): boolean {
  return msg.type === 'td.frame.v1';
}

/** Per-client outbound: latest-only slot for P1 + bounded FIFO for everything else. */
class ClientOutbound {
  /** Serialized td.frame.v1; newer broadcast overwrites before send. */
  p1Payload: string | null = null;
  /** Pre-serialized non-P1 messages in order. */
  fifo: string[] = [];
  scheduled = false;

  hasWork(): boolean {
    return this.p1Payload !== null || this.fifo.length > 0;
  }

  /** @param serialized JSON string (shared ref across clients for broadcast is OK) */
  enqueue(serialized: string, p1: boolean): void {
    if (p1) {
      this.p1Payload = serialized;
      return;
    }
    this.fifo.push(serialized);
    while (this.fifo.length > OUTBOUND_FIFO_MAX) {
      this.fifo.shift();
    }
  }
}

export class GatewayWebSocketServer {
  private wss?: WebSocketServer;
  private clients = new Set<WebSocket>();
  private lastPong = new Map<WebSocket, number>();
  private pending = new Map<WebSocket, ClientOutbound>();
  private heartbeatInterval?: ReturnType<typeof setInterval>;

  constructor(private port: number) {}

  start(): void {
    this.wss = new WebSocketServer({ port: this.port });
    this.wss.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        console.error(`[WS] ERROR: Port ${this.port} is already in use.`);
        console.error(`[WS] Another gateway instance may be running. Kill it first:`);
        console.error(`       Get-NetTCPConnection -LocalPort ${this.port} | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`);
      } else {
        console.error('[WS] Server error:', err);
      }
      process.exit(1);
    });
    this.wss.on('connection', (ws: WebSocket) => {
      console.log('[WS] Client connected');
      this.clients.add(ws);
      this.lastPong.set(ws, Date.now());
      this.onConnect?.(ws);

      ws.on('pong', () => {
        this.lastPong.set(ws, Date.now());
      });

      ws.on('close', () => {
        this.removeClient(ws);
        console.log('[WS] Client disconnected');
      });

      ws.on('error', (err) => {
        console.error('[WS] Client error:', err);
        this.removeClient(ws);
      });

      // Handle incoming commands from dashboard
      ws.on('message', (data: Buffer) => {
        try {
          const msg = JSON.parse(data.toString()) as WSMessage;
          this.handleCommand(msg, ws);
        } catch (err) {
          console.error('[WS] Invalid message:', err);
        }
      });
    });

    // Heartbeat: ping clients and terminate stale ones
    this.heartbeatInterval = setInterval(() => {
      const now = Date.now();
      for (const ws of this.clients) {
        if (ws.readyState === WebSocket.OPEN) {
          const lastPong = this.lastPong.get(ws) || 0;
          if (now - lastPong > HEARTBEAT_INTERVAL_MS + HEARTBEAT_TIMEOUT_MS) {
            console.warn('[WS] Client heartbeat timeout, terminating');
            ws.terminate();
            this.removeClient(ws);
            continue;
          }
          ws.ping();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);

    console.log(`[WS] Server listening on ws://localhost:${this.port}`);
  }

  stop(): void {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    for (const ws of this.clients) ws.terminate();
    this.clients.clear();
    this.lastPong.clear();
    this.pending.clear();
    this.wss?.close();
  }

  broadcast(msg: WSMessage): void {
    const p1 = isP1Replaceable(msg);
    const payload = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      this.enqueueOutbound(ws, payload, p1);
    }
  }

  sendTo(ws: WebSocket, msg: WSMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const p1 = isP1Replaceable(msg);
    const payload = JSON.stringify(msg);
    this.enqueueOutbound(ws, payload, p1);
  }

  private getOutbound(ws: WebSocket): ClientOutbound {
    let o = this.pending.get(ws);
    if (!o) {
      o = new ClientOutbound();
      this.pending.set(ws, o);
    }
    return o;
  }

  private enqueueOutbound(ws: WebSocket, serialized: string, p1: boolean): void {
    const o = this.getOutbound(ws);
    o.enqueue(serialized, p1);
    this.scheduleDrain(ws);
  }

  private scheduleDrain(ws: WebSocket): void {
    const o = this.getOutbound(ws);
    if (o.scheduled) return;
    o.scheduled = true;
    setImmediate(() => {
      this.drainClient(ws);
    });
  }

  /**
   * G-A.5: drain one P1 frame (if any) then FIFO while under soft buffer cap;
   * reschedules if work remains or socket buffer is full.
   */
  private drainClient(ws: WebSocket): void {
    const o = this.pending.get(ws);
    if (!o) return;
    o.scheduled = false;
    if (ws.readyState !== WebSocket.OPEN) return;

    const softCap = Math.floor(MAX_BUFFERED_AMOUNT_BYTES * 0.75);

    try {
      for (;;) {
        if (ws.bufferedAmount >= softCap) break;
        let moved = false;
        if (o.p1Payload !== null) {
          const pl = o.p1Payload;
          o.p1Payload = null;
          ws.send(pl);
          moved = true;
        } else if (o.fifo.length > 0) {
          ws.send(o.fifo.shift()!);
          moved = true;
        }
        if (!moved) break;
      }
    } catch (err) {
      console.error('[WS] send failed, removing client:', err);
      this.removeClient(ws);
      return;
    }

    if (o.hasWork() && ws.readyState === WebSocket.OPEN) {
      o.scheduled = true;
      setImmediate(() => {
        this.drainClient(ws);
      });
    }
  }

  private removeClient(ws: WebSocket): void {
    this.clients.delete(ws);
    this.lastPong.delete(ws);
    this.pending.delete(ws);
  }

  private async handleCommand(msg: WSMessage, ws: WebSocket): Promise<void> {
    if (msg.type === 'command') {
      console.log('[WS] Received command:', msg);
      // Commands are forwarded to the unifier for processing
      await this.onCommand?.(msg);
      return;
    }

    if (msg.type === 'esp32.event') {
      const bridgeEvent = (msg as BridgeEventMessage).event;
      if (bridgeEvent && typeof bridgeEvent === 'object') {
        await this.onBridgeEvent?.(bridgeEvent as WSMessage);
      }
    }
  }

  onConnect?: (ws: WebSocket) => void;
  onCommand?: (msg: WSMessage) => void | Promise<void>;
  onBridgeEvent?: (event: WSMessage) => void | Promise<void>;
}
