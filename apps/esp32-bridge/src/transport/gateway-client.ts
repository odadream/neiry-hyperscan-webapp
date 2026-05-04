import WebSocket from 'ws';
import type { BridgeEvent } from '../protocol.js';
import { Logger } from '../logger.js';

/**
 * G-A: lifecycle state of the WebSocket connection to Gateway.
 * - `closed`: never opened, or explicitly closed by `close()`. No retry pending.
 * - `connecting`: a `new WebSocket()` is in flight, or a backoff timer is armed.
 * - `open`: socket is OPEN and able to accept `sendEvent`.
 */
export type GatewayClientState = 'closed' | 'connecting' | 'open';

export interface GatewayClientStatus {
  url: string;
  state: GatewayClientState;
  reconnectAttempts: number;
  /** Total successful opens since construction (0 means we never connected). */
  openCount: number;
  /** Last connect attempt (epoch ms) for diagnostics. */
  lastAttemptAt: number | null;
  lastOpenAt: number | null;
  lastCloseAt: number | null;
  nextDelayMs: number | null;
}

const INITIAL_DELAY_MS = 500;
const MAX_DELAY_MS = 30_000;
const JITTER_RATIO = 0.2;

export class GatewayClient {
  private readonly logger = new Logger('gateway-client');
  private socket: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private state: GatewayClientState = 'closed';
  private reconnectAttempts = 0;
  private openCount = 0;
  private lastAttemptAt: number | null = null;
  private lastOpenAt: number | null = null;
  private lastCloseAt: number | null = null;
  private nextDelayMs: number | null = null;
  private intentionalClose = false;

  constructor(
    private readonly url: string,
    private readonly moduleId: string,
  ) {}

  connect(): void {
    this.intentionalClose = false;
    this.doConnect();
  }

  /** Snapshot of connection lifecycle for /health and diagnostics. */
  getStatus(): GatewayClientStatus {
    return {
      url: this.url,
      state: this.state,
      reconnectAttempts: this.reconnectAttempts,
      openCount: this.openCount,
      lastAttemptAt: this.lastAttemptAt,
      lastOpenAt: this.lastOpenAt,
      lastCloseAt: this.lastCloseAt,
      nextDelayMs: this.nextDelayMs,
    };
  }

  private doConnect(): void {
    if (this.intentionalClose) return;
    if (this.socket?.readyState === WebSocket.CONNECTING || this.socket?.readyState === WebSocket.OPEN) {
      return;
    }

    this.state = 'connecting';
    this.lastAttemptAt = Date.now();

    try {
      this.socket = new WebSocket(this.url);

      this.socket.on('open', () => {
        this.state = 'open';
        this.openCount += 1;
        this.lastOpenAt = Date.now();
        this.logger.info('Gateway connected', {
          url: this.url,
          attempts: this.reconnectAttempts,
        });
        this.reconnectAttempts = 0;
        this.nextDelayMs = null;
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
      });

      this.socket.on('close', () => {
        this.lastCloseAt = Date.now();
        const wasOpen = this.state === 'open';
        if (this.intentionalClose) {
          this.state = 'closed';
          this.logger.info('Gateway closed (intentional)');
          return;
        }
        this.logger.warn('Gateway disconnected, will reconnect', { wasOpen });
        this.scheduleReconnect();
      });

      this.socket.on('error', (err) => {
        // 'error' is followed by 'close' on Node ws; let close drive
        // reconnect bookkeeping. Just log the cause.
        this.logger.warn('Gateway WS error', { message: err.message });
      });
    } catch (err) {
      this.logger.error('Gateway connect failed', { error: String(err) });
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.intentionalClose) return;
    if (this.reconnectTimer) return;
    const delay = this.computeDelay();
    this.nextDelayMs = delay;
    this.reconnectAttempts += 1;
    this.state = 'connecting';
    this.logger.info('Gateway reconnect scheduled', {
      attempt: this.reconnectAttempts,
      delayMs: delay,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.doConnect();
    }, delay);
  }

  /**
   * Exponential backoff with ±20% jitter, capped at 30 s.
   * attempt = 0 (first failure) → ~500 ms (±20%)
   * attempt = 1 → ~1 s, then 2 s, 4 s, 8 s, 16 s, 30 s, 30 s, …
   */
  private computeDelay(): number {
    const base = Math.min(MAX_DELAY_MS, INITIAL_DELAY_MS * Math.pow(2, this.reconnectAttempts));
    const jitter = base * JITTER_RATIO;
    // Symmetric jitter around `base`.
    const offset = (Math.random() * 2 - 1) * jitter;
    return Math.max(100, Math.round(base + offset));
  }

  sendEvent(event: BridgeEvent): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(
      JSON.stringify({
        type: 'esp32.event',
        event,
        moduleId: this.moduleId,
      }),
    );
  }

  close(): void {
    this.intentionalClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.nextDelayMs = null;
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
    }
    this.socket = null;
    this.state = 'closed';
  }
}
