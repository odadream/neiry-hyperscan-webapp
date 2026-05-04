// WebSocket server — broadcasts unified state to all connected dashboard clients.

import { WebSocketServer, WebSocket } from 'ws';

export interface WSMessage {
  type: string;
  [key: string]: unknown;
}

export interface BridgeEventMessage extends WSMessage {
  type: 'esp32.event';
  event: WSMessage;
  /** ESP32_MODULE_ID from bridge (E1, E2, …). */
  moduleId?: string;
}

/** Payload for Unifier bridge ingress (ESP32 edge module + firmware event). */
export interface BridgeIngressContext {
  event: WSMessage;
  moduleId?: string;
}

export type WsOutboundPriority = 'p0' | 'p1' | 'p2';

/**
 * G-B: P0 control/status, P1 td.frame.v1, P2 best-effort / high volume.
 */
export function classifyWsOutboundPriority(msg: WSMessage): WsOutboundPriority {
  switch (msg.type) {
    case 'command.ack':
    case 'device.info':
    case 'device.state':
    case 'device.battery':
    case 'system.status':
    case 'esp32.error':
    case 'gateway.health.v1':
    case 'session.status.v1':
    case 'system.reboot.status.v1':
      return 'p0';
    case 'td.frame.v1':
      return 'p1';
    case 'device.quality.v1':
    case 'device.impedance.v1':
    case 'calibration.status.v1':
    case 'device.artifacts.v1':
    case 'sync.matrix.v1':
      return 'p2';
    default:
      return 'p2';
  }
}

/** Named export for docs / future health probes (G-C). */
export const WSTransportQoS = {
  classify: classifyWsOutboundPriority,
} as const;

/** G-A.5 / G-B: per-socket TCP buffer cap. */
const MAX_BUFFERED_AMOUNT_BYTES = 4 * 1024 * 1024;

const P0_FIFO_MAX = 96;
const P2_FIFO_MAX_NORMAL = 384;
const P2_FIFO_MAX_DEGRADED = 96;
/** G-C.5: forced tight P2 cap while Gateway auto-degradation is active. */
const P2_FIFO_MAX_GC55 = 48;
/** Sum of P2 queue depths across clients — above this, tighten P2 caps. */
const P2_PRESSURE_THRESHOLD = 600;

const HEARTBEAT_INTERVAL_MS = 30000;
const HEARTBEAT_TIMEOUT_MS = 60000;

export interface GatewayTransportQoSCounters {
  p0Dropped: number;
  p2Dropped: number;
  p1Coalesced: number;
}

interface EnqueueDropCounts {
  p0Dropped: number;
  p2Dropped: number;
}

/** Per-client outbound: P0 FIFO, P1 latest-only, P2 FIFO with dynamic cap. */
class ClientOutbound {
  p0Fifo: string[] = [];
  /** Serialized td.frame.v1 */
  p1Payload: string | null = null;
  p2Fifo: string[] = [];
  scheduled = false;

  hasWork(): boolean {
    return this.p0Fifo.length > 0 || this.p1Payload !== null || this.p2Fifo.length > 0;
  }

  hasP1Pending(): boolean {
    return this.p1Payload !== null;
  }

  enqueue(serialized: string, priority: WsOutboundPriority, p2Cap: number): EnqueueDropCounts {
    const drops: EnqueueDropCounts = { p0Dropped: 0, p2Dropped: 0 };
    if (priority === 'p1') {
      this.p1Payload = serialized;
      return drops;
    }
    if (priority === 'p0') {
      this.p0Fifo.push(serialized);
      while (this.p0Fifo.length > P0_FIFO_MAX) {
        this.p0Fifo.shift();
        drops.p0Dropped += 1;
      }
      return drops;
    }
    this.p2Fifo.push(serialized);
    while (this.p2Fifo.length > p2Cap) {
      this.p2Fifo.shift();
      drops.p2Dropped += 1;
    }
    return drops;
  }
}

export class GatewayWebSocketServer {
  private wss?: WebSocketServer;
  private clients = new Set<WebSocket>();
  private lastPong = new Map<WebSocket, number>();
  private pending = new Map<WebSocket, ClientOutbound>();
  private heartbeatInterval?: ReturnType<typeof setInterval>;
  private pressureInterval?: ReturnType<typeof setInterval>;

  /** G-B: current P2 FIFO cap per client (tightened under backlog pressure). */
  private p2FifoCap = P2_FIFO_MAX_NORMAL;

  /** G-C.5: when true, per-client P2 enqueue cap is capped at P2_FIFO_MAX_GC55. */
  private transportGc55Degraded = false;

  private readonly qosCounters: GatewayTransportQoSCounters = {
    p0Dropped: 0,
    p2Dropped: 0,
    p1Coalesced: 0,
  };

  constructor(private port: number) {}

  /** G-B: counters since process start (for future gateway.health.v1). */
  getTransportQoSCounters(): GatewayTransportQoSCounters {
    return { ...this.qosCounters };
  }

  /** G-C: per-broadcast outbound queue / buffer metrics for HealthReporter. */
  /**
   * G-C.5: Gateway auto-degradation tightens P2 outbound FIFO regardless of
   * the 5 s pressure sampler (which may still raise/lower the baseline cap).
   */
  setGc55TransportDegraded(active: boolean): void {
    this.transportGc55Degraded = active;
    if (active) {
      this.p2FifoCap = Math.min(this.p2FifoCap, P2_FIFO_MAX_GC55);
      console.warn(`[WS QoS] G-C.5 transport degraded — per-client P2 cap≤${P2_FIFO_MAX_GC55}`);
    } else {
      this.sampleP2Pressure();
    }
  }

  private getEnqueueP2Cap(): number {
    if (this.transportGc55Degraded) {
      return P2_FIFO_MAX_GC55;
    }
    return this.p2FifoCap;
  }

  getOutboundMetrics(): {
    clientCount: number;
    maxBufferedBytes: number;
    queuedP1: number;
    queuedP2: number;
  } {
    let maxBuffered = 0;
    let queuedP1 = 0;
    let queuedP2 = 0;
    for (const ws of this.clients) {
      if (ws.bufferedAmount > maxBuffered) maxBuffered = ws.bufferedAmount;
      const o = this.pending.get(ws);
      if (!o) continue;
      if (o.p1Payload !== null) queuedP1 += 1;
      queuedP2 += o.p2Fifo.length;
    }
    return {
      clientCount: this.clients.size,
      maxBufferedBytes: maxBuffered,
      queuedP1,
      queuedP2,
    };
  }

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

      ws.on('message', (data: Buffer) => {
        try {
          const msg = JSON.parse(data.toString()) as WSMessage;
          void this.handleCommand(msg);
        } catch (err) {
          console.error('[WS] Invalid message:', err);
        }
      });
    });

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

    this.pressureInterval = setInterval(() => {
      this.sampleP2Pressure();
    }, 5000);

    console.log(`[WS] Server listening on ws://localhost:${this.port}`);
    console.log('[WS] G-B transport: P0/P1/P2 lanes, P2 pressure-aware cap');
  }

  stop(): void {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    if (this.pressureInterval) clearInterval(this.pressureInterval);
    for (const ws of this.clients) ws.terminate();
    this.clients.clear();
    this.lastPong.clear();
    this.pending.clear();
    this.wss?.close();
  }

  broadcast(msg: WSMessage): void {
    const priority = classifyWsOutboundPriority(msg);
    const payload = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      this.enqueueOutbound(ws, payload, priority);
    }
  }

  sendTo(ws: WebSocket, msg: WSMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const priority = classifyWsOutboundPriority(msg);
    const payload = JSON.stringify(msg);
    this.enqueueOutbound(ws, payload, priority);
  }

  private getOutbound(ws: WebSocket): ClientOutbound {
    let o = this.pending.get(ws);
    if (!o) {
      o = new ClientOutbound();
      this.pending.set(ws, o);
    }
    return o;
  }

  private enqueueOutbound(ws: WebSocket, serialized: string, priority: WsOutboundPriority): void {
    const o = this.getOutbound(ws);
    if (priority === 'p1' && o.hasP1Pending()) {
      this.qosCounters.p1Coalesced += 1;
    }
    const drops = o.enqueue(serialized, priority, this.getEnqueueP2Cap());
    this.qosCounters.p0Dropped += drops.p0Dropped;
    this.qosCounters.p2Dropped += drops.p2Dropped;
    this.scheduleDrain(ws);
  }

  private sampleP2Pressure(): void {
    let sum = 0;
    for (const o of this.pending.values()) {
      sum += o.p2Fifo.length;
    }
    const pressureCap = sum > P2_PRESSURE_THRESHOLD ? P2_FIFO_MAX_DEGRADED : P2_FIFO_MAX_NORMAL;
    const nextCap = this.transportGc55Degraded
      ? Math.min(pressureCap, P2_FIFO_MAX_GC55)
      : pressureCap;
    if (nextCap !== this.p2FifoCap) {
      this.p2FifoCap = nextCap;
      console.warn(`[WS QoS] P2 backlog≈${sum} — per-client P2 cap=${nextCap} (pressure mode)`);
    }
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
   * G-B: drain P0 first (strict), then one P1, then P2 burst; repeat until
   * socket buffer soft cap or all queues empty.
   */
  private drainClient(ws: WebSocket): void {
    const o = this.pending.get(ws);
    if (!o) return;
    o.scheduled = false;
    if (ws.readyState !== WebSocket.OPEN) return;

    const softCap = Math.floor(MAX_BUFFERED_AMOUNT_BYTES * 0.75);

    try {
      for (let wave = 0; wave < 64; wave++) {
        if (ws.bufferedAmount >= softCap) break;

        let progressed = false;
        for (let i = 0; i < 8 && o.p0Fifo.length > 0 && ws.bufferedAmount < softCap; i++) {
          ws.send(o.p0Fifo.shift()!);
          progressed = true;
        }
        if (o.p1Payload !== null && ws.bufferedAmount < softCap) {
          const pl = o.p1Payload;
          o.p1Payload = null;
          ws.send(pl);
          progressed = true;
        }
        for (let i = 0; i < 24 && o.p2Fifo.length > 0 && ws.bufferedAmount < softCap; i++) {
          ws.send(o.p2Fifo.shift()!);
          progressed = true;
        }
        if (!progressed) break;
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

  private async handleCommand(msg: WSMessage): Promise<void> {
    if (msg.type === 'command') {
      console.log('[WS] Received command:', msg);
      await this.onCommand?.(msg);
      return;
    }

    if (msg.type === 'ui.event.v1') {
      // Cycle log channel — silently noop when no recorder is attached.
      try {
        await this.onUiEvent?.(msg);
      } catch (err) {
        console.error('[WS] ui.event.v1 handler error:', err);
      }
      return;
    }

    if (msg.type === 'esp32.event') {
      const raw = msg as BridgeEventMessage;
      const bridgeEvent = raw.event;
      const moduleId = typeof raw.moduleId === 'string' ? raw.moduleId : undefined;
      if (bridgeEvent && typeof bridgeEvent === 'object') {
        await this.onBridgeEvent?.({ event: bridgeEvent as WSMessage, moduleId });
      }
    }
  }

  onConnect?: (ws: WebSocket) => void;
  onCommand?: (msg: WSMessage) => void | Promise<void>;
  onBridgeEvent?: (ctx: BridgeIngressContext) => void | Promise<void>;
  /** Hook for cycle-recorder ingestion of dashboard UI events. */
  onUiEvent?: (msg: WSMessage) => void | Promise<void>;
}
