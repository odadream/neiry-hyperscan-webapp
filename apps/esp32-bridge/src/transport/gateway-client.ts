import WebSocket from 'ws';
import type { BridgeEvent } from '../protocol.js';
import { Logger } from '../logger.js';

export class GatewayClient {
  private readonly logger = new Logger('gateway-client');
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly reconnectDelayMs = 3000;

  constructor(private readonly url: string) {}

  connect(): void {
    this.doConnect();
  }

  private doConnect(): void {
    if (this.socket?.readyState === WebSocket.CONNECTING || this.socket?.readyState === WebSocket.OPEN) {
      return;
    }

    try {
      this.socket = new WebSocket(this.url);

      this.socket.on('open', () => {
        this.logger.info('Gateway connected');
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
      });

      this.socket.on('close', () => {
        this.logger.warn('Gateway disconnected, will reconnect');
        this.scheduleReconnect();
      });

      this.socket.on('error', (err) => {
        this.logger.error('Gateway WS error', { message: err.message });
        this.scheduleReconnect();
      });
    } catch (err) {
      this.logger.error('Gateway connect failed', { error: String(err) });
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.doConnect();
    }, this.reconnectDelayMs);
  }

  sendEvent(event: BridgeEvent): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(
      JSON.stringify({
        type: 'esp32.event',
        event,
      }),
    );
  }

  close(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.socket?.close();
    this.socket = null;
  }
}
