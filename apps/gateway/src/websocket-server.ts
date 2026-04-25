// WebSocket server — broadcasts unified state to all connected dashboard clients.

import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';

export interface WSMessage {
  type: string;
  [key: string]: unknown;
}

export class GatewayWebSocketServer {
  private wss?: WebSocketServer;
  private clients = new Set<WebSocket>();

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
      ws.on('close', () => {
        this.clients.delete(ws);
        console.log('[WS] Client disconnected');
      });
      ws.on('error', (err) => {
        console.error('[WS] Client error:', err);
        this.clients.delete(ws);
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
    console.log(`[WS] Server listening on ws://localhost:${this.port}`);
  }

  stop(): void {
    for (const ws of this.clients) ws.close();
    this.clients.clear();
    this.wss?.close();
  }

  broadcast(msg: WSMessage): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  sendTo(ws: WebSocket, msg: WSMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  private async handleCommand(msg: WSMessage, ws: WebSocket): Promise<void> {
    if (msg.type === 'command') {
      console.log('[WS] Received command:', msg);
      // Commands are forwarded to the unifier for processing
      await this.onCommand?.(msg);
    }
  }

  onCommand?: (msg: WSMessage) => void | Promise<void>;
}
