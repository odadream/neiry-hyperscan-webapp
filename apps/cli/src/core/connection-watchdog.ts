// Connection Watchdog — monitors device health and auto-reconnects

import { DeviceManager } from './device-manager.js';
import { ConnectionOrchestrator } from './connection-orchestrator.js';
import { Logger } from './logger.js';

const WATCHDOG_INTERVAL_MS = 5000; // Check every 5 seconds
const PACKET_TIMEOUT_MS = 5000;    // Reconnect if no packets for 5s
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_BACKOFF_MS = [1000, 2000, 4000, 8000, 15000]; // Exponential backoff

interface DeviceWatchState {
  deviceId: string;
  lastPacketTime: number;
  reconnectAttempts: number;
  isReconnecting: boolean;
}

export class ConnectionWatchdog {
  private manager: DeviceManager;
  private orchestrator: ConnectionOrchestrator;
  private logger: Logger;
  private states = new Map<string, DeviceWatchState>();
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private pendingCheck: Promise<void> | null = null;

  constructor(
    manager: DeviceManager,
    orchestrator: ConnectionOrchestrator,
    logger: Logger
  ) {
    this.manager = manager;
    this.orchestrator = orchestrator;
    this.logger = logger;
  }

  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    this.logger.info('watchdog', 'Connection watchdog started');

    // Use recursive setTimeout instead of setInterval to prevent overlap
    const tick = () => {
      if (!this.isRunning) return;
      this.pendingCheck = this.checkAllDevices();
      this.pendingCheck.catch((err) => {
        this.logger.error('watchdog', `Check failed: ${err instanceof Error ? err.message : String(err)}`);
      }).finally(() => {
        this.pendingCheck = null;
        if (this.isRunning) {
          this.timer = setTimeout(tick, WATCHDOG_INTERVAL_MS);
        }
      });
    };
    this.timer = setTimeout(tick, WATCHDOG_INTERVAL_MS);
  }

  stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.logger.info('watchdog', 'Connection watchdog stopped');
  }

  /** Call this when a packet is received from a device */
  onPacketReceived(deviceId: string): void {
    const now = Date.now();
    let state = this.states.get(deviceId);
    if (!state) {
      state = {
        deviceId,
        lastPacketTime: now,
        reconnectAttempts: 0,
        isReconnecting: false,
      };
      this.states.set(deviceId, state);
    } else {
      state.lastPacketTime = now;
      // Reset reconnect attempts on successful packet
      if (state.reconnectAttempts > 0) {
        state.reconnectAttempts = 0;
        this.logger.success('watchdog', `Device ${deviceId} recovered`, { deviceId });
      }
    }
  }

  /** Register a new device for monitoring */
  registerDevice(deviceId: string): void {
    if (!this.states.has(deviceId)) {
      this.states.set(deviceId, {
        deviceId,
        lastPacketTime: Date.now(),
        reconnectAttempts: 0,
        isReconnecting: false,
      });
    }
  }

  /** Unregister a device */
  unregisterDevice(deviceId: string): void {
    this.states.delete(deviceId);
  }

  private async checkAllDevices(): Promise<void> {
    const now = Date.now();

    for (const state of this.states.values()) {
      if (state.isReconnecting) continue;

      const elapsed = now - state.lastPacketTime;
      if (elapsed > PACKET_TIMEOUT_MS) {
        await this.handleTimeout(state);
      }
    }
  }

  private async handleTimeout(state: DeviceWatchState): Promise<void> {
    const deviceId = state.deviceId;

    if (state.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.logger.error('watchdog', `Device ${deviceId} max reconnect attempts exceeded`, { deviceId, attempts: state.reconnectAttempts });
      return;
    }

    state.isReconnecting = true;
    state.reconnectAttempts++;

    const delay = RECONNECT_BACKOFF_MS[Math.min(state.reconnectAttempts - 1, RECONNECT_BACKOFF_MS.length - 1)];

    this.logger.warn('watchdog', `Device ${deviceId} timeout (${Date.now() - state.lastPacketTime}ms), reconnecting (attempt ${state.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}, delay ${delay}ms)`, { deviceId, attempt: state.reconnectAttempts });

    try {
      // Add timeout to reconnect to prevent indefinite hang
      const reconnectPromise = this.orchestrator.reconnect(deviceId);
      const timeoutPromise = new Promise<void>((_, reject) => {
        setTimeout(() => reject(new Error('Reconnect timeout')), 30000);
      });
      await Promise.race([reconnectPromise, timeoutPromise]);
      state.lastPacketTime = Date.now();
      this.logger.success('watchdog', `Device ${deviceId} reconnected`, { deviceId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.error('watchdog', `Device ${deviceId} reconnect failed: ${msg}`, { deviceId });
    } finally {
      state.isReconnecting = false;
    }
  }
}
