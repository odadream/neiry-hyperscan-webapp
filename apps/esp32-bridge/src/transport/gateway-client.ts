import WebSocket from 'ws';
import type { BridgeEvent } from '../protocol.js';

export class GatewayClient {
  private socket: WebSocket | null = null;

  constructor(private readonly url: string) {}

  connect(): void {
    this.socket = new WebSocket(this.url);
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
    this.socket?.close();
  }
}
