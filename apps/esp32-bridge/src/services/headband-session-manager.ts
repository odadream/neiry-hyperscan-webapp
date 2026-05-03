import type { BridgeCommand, BridgeEvent, HeadbandDescriptor } from '../protocol.js';
import { Logger } from '../logger.js';
import { createCommandId } from '../utils/ids.js';

interface SessionManagerOptions {
  maxDevices: number;
  targetMacs: string[];
}

interface InflightCommand {
  id: string;
  type: 'device.connect' | 'stream.start';
  deviceMac?: string;
  sentAt: number;
  deadlineMs: number;
  attempt: number;
}

export class HeadbandSessionManager {
  private readonly logger = new Logger('session-manager');
  private readonly discovered = new Map<string, HeadbandDescriptor>();
  private readonly connected = new Set<string>();
  private readonly pendingStreamStart = new Set<string>();
  private readonly reconnectAttempts = new Map<string, number>();
  private readonly inflightCommands = new Map<string, InflightCommand>();
  /** MACs for which we must not auto-reconnect (explicit control-server `device.disconnect`). */
  private readonly reconnectSuppressedMacs = new Set<string>();
  private lastPongAt = 0;
  private bridgeReady = false;

  constructor(private readonly options: SessionManagerOptions) {}

  /** Call before sending `device.disconnect` from the control server so drops stay dropped. */
  suppressReconnect(deviceMac: string): void {
    const mac = HeadbandSessionManager.normMac(deviceMac);
    if (mac.length === 0) return;
    this.reconnectSuppressedMacs.add(mac);
  }

  /** Call before sending `device.connect` so periodic logic may attach again. */
  allowReconnect(deviceMac: string): void {
    const mac = HeadbandSessionManager.normMac(deviceMac);
    if (mac.length === 0) return;
    this.reconnectSuppressedMacs.delete(mac);
  }

  private static normMac(deviceMac: string): string {
    return deviceMac.trim().toLowerCase();
  }

  buildInitialCommands(): BridgeCommand[] {
    return [
      { id: createCommandId(), type: 'scan.start' },
      { id: createCommandId(), type: 'ping' },
    ];
  }

  buildShutdownCommands(): BridgeCommand[] {
    const commands: BridgeCommand[] = [];
    for (const mac of this.connected) {
      commands.push({ id: createCommandId(), type: 'stream.stop', deviceMac: mac });
      commands.push({ id: createCommandId(), type: 'device.disconnect', deviceMac: mac });
    }
    commands.push({ id: createCommandId(), type: 'scan.stop' });
    return commands;
  }

  handleEvent(event: BridgeEvent): BridgeCommand[] {
    if (event.type === 'bridge.ready') {
      this.bridgeReady = true;
      return [];
    }

    if (event.type === 'scan.result') {
      const descriptor = this.extractDescriptor(event);
      if (descriptor) {
        this.discovered.set(descriptor.mac, descriptor);
      }
      return this.buildConnectCommands();
    }

    if (event.type === 'device.connected' && event.deviceMac) {
      this.connected.add(event.deviceMac);
      this.reconnectAttempts.delete(event.deviceMac);
      this.ackInflight('device.connect', event.deviceMac);
      this.pendingStreamStart.add(event.deviceMac);
      return this.buildConnectCommands();
    }

    if (event.type === 'device.disconnected' && event.deviceMac) {
      const mac = event.deviceMac;
      this.connected.delete(mac);
      this.pendingStreamStart.delete(mac);
      const suppressed = this.reconnectSuppressedMacs.has(HeadbandSessionManager.normMac(mac));
      if (suppressed) {
        return [];
      }
      const attempt = (this.reconnectAttempts.get(mac) ?? 0) + 1;
      this.reconnectAttempts.set(mac, attempt);
      return [{ id: createCommandId(), type: 'device.connect', deviceMac: mac, payload: { attempt } }];
    }

    if (event.type === 'pong') {
      this.lastPongAt = Date.now();
    }

    // Avoid racing GATT setup: only start stream after MTU exchange succeeded.
    // If MTU exchange fails, we keep the session idle to avoid conflicting GATT ops.
    if (event.type === 'diag.state' && event.payload?.state === 'mtu-exchanged') {
      return this.buildStreamStartCommands();
    }

    // Fallback: if MTU exchange failed but services are ready, start stream anyway.
    // Default MTU (23 bytes) is sufficient for Headband Pro EEG notifications.
    if (event.type === 'diag.tick' && event.deviceMac) {
      if (event.payload?.servicesReady && this.pendingStreamStart.has(event.deviceMac)) {
        return this.buildStreamStartCommands();
      }
    }

    if (event.type === 'stream.packet' && event.deviceMac) {
      this.ackInflight('stream.start', event.deviceMac);
    }

    if (event.type === 'error' && event.deviceMac) {
      const code = event.payload?.code ?? '';
      if (code === 'NOT_ENCRYPTED' && this.connected.has(event.deviceMac)) {
        this.pendingStreamStart.add(event.deviceMac);
        return [];
      }
      if (code === 'NOT_CONNECTED' && this.connected.has(event.deviceMac)) {
        this.pendingStreamStart.add(event.deviceMac);
        return [];
      }
      if (this.reconnectSuppressedMacs.has(HeadbandSessionManager.normMac(event.deviceMac))) {
        return [];
      }
      const attempt = (this.reconnectAttempts.get(event.deviceMac) ?? 0) + 1;
      if (attempt <= 5) {
        this.reconnectAttempts.set(event.deviceMac, attempt);
        return [
          {
            id: createCommandId(),
            type: 'device.connect',
            deviceMac: event.deviceMac,
            payload: { attempt, reason: 'error-retry' },
          },
        ];
      }
    }

    return [];
  }

  getStatus(): { discovered: number; connected: number } {
    return { discovered: this.discovered.size, connected: this.connected.size };
  }

  isBridgeReady(): boolean {
    return this.bridgeReady;
  }

  trackCommand(cmd: BridgeCommand): void {
    if (cmd.type !== 'device.connect' && cmd.type !== 'stream.start') return;
    if (cmd.type === 'device.connect' && cmd.deviceMac) {
      for (const [id, inflight] of this.inflightCommands) {
        if (inflight.type === 'device.connect' && inflight.deviceMac === cmd.deviceMac) {
          this.inflightCommands.delete(id);
        }
      }
    }
    const deadline = cmd.type === 'device.connect' ? 15_000 : 5_000;
    this.inflightCommands.set(cmd.id, {
      id: cmd.id,
      type: cmd.type,
      deviceMac: cmd.deviceMac,
      sentAt: Date.now(),
      deadlineMs: Date.now() + deadline,
      attempt: 1,
    });
  }

  checkTimeouts(): BridgeCommand[] {
    const now = Date.now();
    const commands: BridgeCommand[] = [];
    for (const [id, inflight] of this.inflightCommands) {
      if (now < inflight.deadlineMs) continue;
      this.inflightCommands.delete(id);
      if (inflight.type === 'device.connect' && inflight.attempt <= 3) {
        const mac = inflight.deviceMac ?? '';
        if (this.reconnectSuppressedMacs.has(HeadbandSessionManager.normMac(mac))) continue;
        this.reconnectAttempts.set(mac, (this.reconnectAttempts.get(mac) ?? 0) + 1);
        commands.push({
          id: createCommandId(),
          type: 'device.connect',
          deviceMac: inflight.deviceMac,
          payload: { attempt: inflight.attempt + 1, reason: 'timeout-retry' },
        });
      } else if (inflight.type === 'stream.start' && inflight.attempt <= 2) {
        commands.push({
          id: createCommandId(),
          type: 'stream.start',
          deviceMac: inflight.deviceMac,
          payload: { attempt: inflight.attempt + 1, reason: 'timeout-retry' },
        });
      }
    }
    return commands;
  }

  buildPeriodicCommands(): BridgeCommand[] {
    const commands: BridgeCommand[] = [{ id: createCommandId(), type: 'ping' }];
    commands.push(...this.buildConnectCommands());
    commands.push(...this.buildStreamStartCommands());
    const now = Date.now();
    if (this.lastPongAt !== 0 && now - this.lastPongAt > 15_000) {
      commands.push({ id: createCommandId(), type: 'scan.start' });
    }
    return commands;
  }

  private ackInflight(type: 'device.connect' | 'stream.start', deviceMac?: string): void {
    for (const [id, inflight] of this.inflightCommands) {
      if (inflight.type === type && inflight.deviceMac === deviceMac) {
        this.inflightCommands.delete(id);
        break;
      }
    }
  }

  private hasInflightConnect(mac: string): boolean {
    const now = Date.now();
    for (const inflight of this.inflightCommands.values()) {
      if (inflight.type === 'device.connect' && inflight.deviceMac === mac) {
        if (now - inflight.sentAt < 5_000) return true;
      }
    }
    return false;
  }

  private inflightConnectCount(): number {
    const now = Date.now();
    let count = 0;
    for (const inflight of this.inflightCommands.values()) {
      if (inflight.type === 'device.connect') {
        if (now - inflight.sentAt < 5_000) count += 1;
      }
    }
    return count;
  }

  private buildConnectCommands(): BridgeCommand[] {
    const commands: BridgeCommand[] = [];
    const remainingSlots =
      this.options.maxDevices - this.connected.size - this.inflightConnectCount();
    if (remainingSlots <= 0) return commands;
    const discoveredMacs = Array.from(this.discovered.keys());
    const preferredTargets = this.options.targetMacs;
    const usePreferredTargets = preferredTargets.length > 0;
    const candidates = usePreferredTargets ? preferredTargets : discoveredMacs;

    for (const mac of candidates) {
      if (commands.length >= remainingSlots) break;
      if (!usePreferredTargets && !this.discovered.has(mac)) continue;
      if (this.reconnectSuppressedMacs.has(HeadbandSessionManager.normMac(mac))) continue;
      if (this.connected.has(mac)) continue;
      if (this.hasInflightConnect(mac)) continue;
      commands.push({
        id: createCommandId(),
        type: 'device.connect',
        deviceMac: mac,
      });
    }

    if (commands.length > 0) {
      this.logger.info('Prepared connect commands', {
        count: commands.length,
        targets: commands.map((x) => x.deviceMac ?? ''),
      });
    }
    return commands;
  }

  private buildStreamStartCommands(): BridgeCommand[] {
    const commands: BridgeCommand[] = [];
    for (const mac of this.connected) {
      if (!this.pendingStreamStart.has(mac)) continue;
      commands.push({ id: createCommandId(), type: 'stream.start', deviceMac: mac });
      this.pendingStreamStart.delete(mac);
    }
    return commands;
  }

  private extractDescriptor(event: BridgeEvent): HeadbandDescriptor | null {
    const payload = event.payload;
    if (!payload) return null;
    const mac = typeof payload.mac === 'string' ? payload.mac : null;
    const name = typeof payload.name === 'string' ? payload.name : null;
    const rssi = typeof payload.rssi === 'number' ? payload.rssi : null;
    if (!mac || !name || rssi === null) return null;
    return { mac, name, rssi };
  }
}
