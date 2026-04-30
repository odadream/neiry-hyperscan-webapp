// WebSocket server — broadcasts unified state to all connected dashboard clients.

import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';

export interface WSMessage {
  type: string;
  [key: string]: unknown;
}

export interface BridgeEventMessage extends WSMessage {
  type: 'esp32.event';
  event: WSMessage;
}

const MAX_BUFFERED_AMOUNT = 100 * 1024 * 1024; // 100 MB — give Dashboard time to startup
const HEARTBEAT_INTERVAL_MS = 30000;
const HEARTBEAT_TIMEOUT_MS = 60000; // 60s — don't kill slow-starting clients

export class GatewayWebSocketServer {
  private wss?: WebSocketServer;
  private clients = new Set<WebSocket>();
  private lastPong = new Map<WebSocket, number>();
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
    this.wss?.close();
  }

  broadcast(msg: WSMessage): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        if (ws.bufferedAmount > MAX_BUFFERED_AMOUNT) {
          console.warn(`[WS] Client buffer overflow (${ws.bufferedAmount} bytes), terminating`);
          ws.terminate();
          this.removeClient(ws);
          continue;
        }
        ws.send(payload);
      }
    }
  }

  sendTo(ws: WebSocket, msg: WSMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      if (ws.bufferedAmount > MAX_BUFFERED_AMOUNT) {
        console.warn(`[WS] Client buffer overflow (${ws.bufferedAmount} bytes), terminating`);
        ws.terminate();
        this.removeClient(ws);
        return;
      }
      ws.send(JSON.stringify(msg));
    }
  }

  private removeClient(ws: WebSocket): void {
    this.clients.delete(ws);
    this.lastPong.delete(ws);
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
