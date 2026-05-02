// Unifies all data sources into a single state and broadcasts diffs via WebSocket.

import type { EEGSample } from './downsampler.js';
import type { OSCMessage } from './osc-listener.js';
import type { SystemStatus } from './system-monitor.js';
import type { GatewayWebSocketServer, WSMessage } from './websocket-server.js';
import type { WebSocket } from 'ws';
import { CommandExecutor } from './command-executor.js';
import { DEVICE_REGISTRY, DEVICE_SERIALS } from 'neiry-ble-core';

export interface DeviceState {
  deviceId: string;
  serial: string;
  macShort: string;
  name: string;
  color: string;
  status: string;
  connectionState: 'disconnected' | 'connecting' | 'connected' | 'streaming';
  rssi: number | null;
  battery: number | null;
  eegBuffer: EEGSample[];
  stats: {
    packetsReceived: number;
    packetsLost: number;
    packetLossPercent: number;
    effectiveSampleRate: number;
  };
  impedance: Record<string, number> | null;
  bandpower: {
    theta: number;
    alpha: number;
    beta: number;
    gamma: number;
  } | null;
  channelMode: 'monopolar' | 'bipolar';
}

export interface SyncPair {
  devices: [string, string];
  plv: Record<string, number>;
  wpli: Record<string, number>;
  coherence: Record<string, number>;
}

export class Unifier {
  private devices = new Map<string, DeviceState>();
  private syncPairs: SyncPair[] = [];
  private systemStatus: SystemStatus | null = null;
  private eegFlushInterval?: ReturnType<typeof setInterval>;
  // G0: coalesce per-message OSC updates into one broadcast per frame tick.
  // Without this, 30 Hz × 12 devices × 4 bands floods the WS layer.
  private frameInterval?: ReturnType<typeof setInterval>;
  private bandpowerDirty = new Set<string>();
  private syncDirty = false;

  constructor(private wss: GatewayWebSocketServer, private executor: CommandExecutor) {}

  start(): void {
    // Flush EEG buffers every 200ms (~5 Hz WebSocket updates)
    this.eegFlushInterval = setInterval(() => this.flushEEG(), 200);
    const frameMs = Number(process.env.GATEWAY_FRAME_INTERVAL_MS) || 33;
    this.frameInterval = setInterval(() => this.flushFrame(), frameMs);
  }

  stop(): void {
    if (this.eegFlushInterval) clearInterval(this.eegFlushInterval);
    if (this.frameInterval) clearInterval(this.frameInterval);
  }

  /** Drain coalesced bandpower / sync updates as one broadcast per device. */
  private flushFrame(): void {
    if (this.bandpowerDirty.size > 0) {
      for (const deviceId of this.bandpowerDirty) {
        if (deviceId === 'all') {
          // 'all' has no DeviceState; track latest aggregate separately.
          if (this.lastAllBandpower) {
            this.wss.broadcast({
              type: 'dsp.bandpower',
              deviceId: 'all',
              ...this.lastAllBandpower,
            });
          }
          continue;
        }
        const dev = this.devices.get(deviceId);
        if (!dev || !dev.bandpower) continue;
        this.wss.broadcast({
          type: 'dsp.bandpower',
          deviceId,
          ...dev.bandpower,
        });
      }
      this.bandpowerDirty.clear();
    }

    if (this.syncDirty) {
      this.wss.broadcast({ type: 'sync.matrix', pairs: this.syncPairs });
      this.syncDirty = false;
    }
  }

  /** Latest aggregate bandpower across devices (for `deviceId === 'all'`). */
  private lastAllBandpower: Partial<Record<'theta' | 'alpha' | 'beta' | 'gamma', number>> | null =
    null;

  // --- LSL EEG samples ---
  onEEGSample(deviceId: string, sample: EEGSample): void {
    let dev = this.devices.get(deviceId);
    if (!dev) {
      dev = this.createDeviceState(deviceId);
      this.devices.set(deviceId, dev);
      this.broadcastDeviceInfo(dev);
    }
    dev.eegBuffer.push(sample);
    // Keep last 10 seconds at 50 Hz = 500 samples
    if (dev.eegBuffer.length > 500) {
      dev.eegBuffer = dev.eegBuffer.slice(-500);
    }
  }

  private flushEEG(): void {
    for (const dev of this.devices.values()) {
      if (dev.eegBuffer.length === 0) continue;
      // Sliding buffer: if client is lagging, drop old samples and keep only
      // the freshest. Never send more than 1 second of data at once.
      const maxBatch = 50; // 1 sec @ 50 Hz
      if (dev.eegBuffer.length > maxBatch) {
        dev.eegBuffer.splice(0, dev.eegBuffer.length - maxBatch);
      }
      const samples = dev.eegBuffer.splice(0, dev.eegBuffer.length);
      const channels: Record<string, number[]> = {};
      for (const s of samples) {
        for (const [ch, val] of Object.entries(s.channels)) {
          if (!channels[ch]) channels[ch] = [];
          channels[ch].push(val);
        }
      }
      this.wss.broadcast({
        type: 'device.eeg',
        deviceId: dev.deviceId,
        ts: Date.now(),
        samples: channels,
      });
    }
  }

  // --- OSC messages ---
  onOSCMessage(msg: OSCMessage): void {
    const addr = msg.address;
    const args = msg.args;
    // Battery: /neiry/status/<id>/battery
    const batteryMatch = addr.match(/^\/neiry\/status\/([^/]+)\/battery$/);
    if (batteryMatch && typeof args[0] === 'number') {
      const shortId = batteryMatch[1];
      const deviceId = this.resolveShortId(shortId);
      this.updateDevice(deviceId, { battery: args[0] });
      this.wss.broadcast({ type: 'device.battery', deviceId, level: args[0] });
      return;
    }

    // Connection: /neiry/status/<id>/connected
    const connMatch = addr.match(/^\/neiry\/status\/([^/]+)\/connected$/);
    if (connMatch && typeof args[0] === 'number') {
      const shortId = connMatch[1];
      const deviceId = this.resolveShortId(shortId);
      const state = args[0] > 0.5 ? 'streaming' : 'connected';
      this.updateDevice(deviceId, { connectionState: state });
      this.wss.broadcast({ type: 'device.state', deviceId, state, rssi: null });
      return;
    }

    // Stats: /neiry/status/<id>/packets_received, /packet_loss_percent, /sample_rate
    const packetsMatch = addr.match(/^\/neiry\/status\/([^/]+)\/packets_received$/);
    if (packetsMatch && typeof args[0] === 'number') {

      const shortId = packetsMatch[1];
      const deviceId = this.resolveShortId(shortId);
      this.updateDeviceStats(deviceId, 'packetsReceived', args[0]);
      return;
    }

    const lossMatch = addr.match(/^\/neiry\/status\/([^/]+)\/packet_loss_percent$/);
    if (lossMatch && typeof args[0] === 'number') {

      const shortId = lossMatch[1];
      const deviceId = this.resolveShortId(shortId);
      this.updateDeviceStats(deviceId, 'packetLossPercent', args[0]);
      return;
    }

    const rateMatch = addr.match(/^\/neiry\/status\/([^/]+)\/sample_rate$/);
    if (rateMatch && typeof args[0] === 'number') {

      const shortId = rateMatch[1];
      const deviceId = this.resolveShortId(shortId);
      this.updateDeviceStats(deviceId, 'effectiveSampleRate', args[0]);
      return;
    }

    // Bandpower: /neiry/<id>/theta ... /gamma
    const bpMatch = addr.match(/^\/neiry\/([^/]+)\/(theta|alpha|beta|gamma)$/);
    if (bpMatch && typeof args[0] === 'number') {
      const shortId = bpMatch[1];
      const band = bpMatch[2] as 'theta' | 'alpha' | 'beta' | 'gamma';
      const deviceId = shortId === 'all' ? 'all' : this.resolveShortId(shortId);
      this.updateBandpower(deviceId, band, args[0]);
      return;
    }

    // Sync: /neiry/sync/<pair>/<metric>/<band>
    const syncMatch = addr.match(/^\/neiry\/sync\/([^/]+)\/([^/]+)\/([^/]+)$/);
    if (syncMatch && typeof args[0] === 'number') {
      const pairKey = syncMatch[1];
      const metric = syncMatch[2];
      const band = syncMatch[3];
      this.updateSync(pairKey, metric, band, args[0]);
      return;
    }
  }

  // --- System status ---
  onSystemStatus(status: SystemStatus): void {
    this.systemStatus = status;
    this.wss.broadcast({ type: 'system.status', ...status });
  }

  // --- ESP32 bridge events ---
  onBridgeEvent(event: WSMessage): void {
    const eventType = String(event.type ?? '');
    const maybeMac = typeof event.deviceMac === 'string' ? event.deviceMac : '';
    const deviceId = maybeMac ? maybeMac.toLowerCase() : '';

    if (eventType === 'device.connected' && deviceId) {
      this.updateDevice(deviceId, { connectionState: 'connected' });
      this.wss.broadcast({ type: 'device.state', deviceId, state: 'connected', rssi: null });
      return;
    }

    if (eventType === 'device.disconnected' && deviceId) {
      this.updateDevice(deviceId, { connectionState: 'disconnected' });
      this.wss.broadcast({ type: 'device.state', deviceId, state: 'disconnected', rssi: null });
      return;
    }

    if (eventType === 'stream.packet' && deviceId) {
      const payload = (event.payload ?? {}) as Record<string, unknown>;
      const frames = Array.isArray(payload.frames) ? payload.frames : [];
      if (frames.length > 0) {
        const dev = this.ensureDevice(deviceId);
        const next = dev.stats.packetsReceived + frames.length;
        dev.stats = {
          ...dev.stats,
          packetsReceived: next,
        };
        this.wss.broadcast({ type: 'device.stats', deviceId, ...dev.stats });
      }
      return;
    }

    if (eventType === 'diag.state' && typeof event.payload === 'object' && event.payload !== null) {
      const payload = event.payload as Record<string, unknown>;
      const state = typeof payload.state === 'string' ? payload.state : '';
      if (deviceId && (state === 'connected' || state === 'streaming' || state === 'waiting')) {
        const mapped =
          state === 'streaming' ? 'streaming' : state === 'connected' ? 'connected' : 'disconnected';
        this.updateDevice(deviceId, { connectionState: mapped });
        this.wss.broadcast({ type: 'device.state', deviceId, state: mapped, rssi: null });
      }
      this.wss.broadcast({ type: 'esp32.diag', event });
      return;
    }

    if (eventType === 'error') {
      this.wss.broadcast({ type: 'esp32.error', event });
      return;
    }

    this.wss.broadcast({ type: 'esp32.event', event });
  }

  // --- Send full state snapshot to a single client (called on connect) ---
  sendSnapshot(ws: WebSocket): void {
    // Send device.info, state, battery, stats, bandpower for all known devices
    for (const dev of this.devices.values()) {
      this.wss.sendTo(ws, {
        type: 'device.info',
        deviceId: dev.deviceId,
        serial: dev.serial,
        macShort: dev.macShort,
        name: dev.name,
        color: dev.color,
        status: dev.status,
      });
      this.wss.sendTo(ws, {
        type: 'device.state',
        deviceId: dev.deviceId,
        state: dev.connectionState,
        rssi: dev.rssi,
      });
      if (dev.battery !== null) {
        this.wss.sendTo(ws, { type: 'device.battery', deviceId: dev.deviceId, level: dev.battery });
      }
      this.wss.sendTo(ws, { type: 'device.stats', deviceId: dev.deviceId, ...dev.stats });
      if (dev.bandpower) {
        this.wss.sendTo(ws, { type: 'dsp.bandpower', deviceId: dev.deviceId, ...dev.bandpower });
      }
    }
    // Send sync pairs if any
    if (this.syncPairs.length > 0) {
      this.wss.sendTo(ws, { type: 'sync.matrix', pairs: this.syncPairs });
    }
    // Send system status if available
    if (this.systemStatus) {
      this.wss.sendTo(ws, { type: 'system.status', ...this.systemStatus });
    }
  }

  // --- Commands from dashboard ---
  async onCommand(msg: WSMessage): Promise<void> {
    console.log('[Unifier] Command received:', msg);
    const action = (msg as Record<string, unknown>).action as string;
    const deviceId = (msg as Record<string, unknown>).deviceId as string | undefined;

    const result = await this.executor.execute(action, deviceId);
    this.wss.broadcast({
      type: 'command.ack',
      action,
      status: result.success ? 'success' : 'error',
      message: result.message,
    });
  }

  // --- Helpers ---
  private createDeviceState(deviceId: string): DeviceState {
    const entry = DEVICE_REGISTRY[deviceId];
    const serial = entry?.serial || DEVICE_SERIALS[deviceId] || 'unknown';
    const macShort = deviceId.replace(/:/g, '').slice(-4).toUpperCase();
    return {
      deviceId,
      serial,
      macShort,
      name: entry?.name || 'Unknown',
      color: entry?.color || 'gray',
      status: entry?.status || 'unpaired',
      connectionState: 'disconnected',
      rssi: null,
      battery: null,
      eegBuffer: [],
      stats: { packetsReceived: 0, packetsLost: 0, packetLossPercent: 0, effectiveSampleRate: 0 },
      impedance: null,
      bandpower: null,
      channelMode: 'monopolar',
    };
  }

  private ensureDevice(deviceId: string): DeviceState {
    let dev = this.devices.get(deviceId);
    if (!dev) {
      dev = this.createDeviceState(deviceId);
      this.devices.set(deviceId, dev);
      this.broadcastDeviceInfo(dev);
    }
    return dev;
  }

  private updateDevice(deviceId: string, patch: Partial<DeviceState>): void {
    let dev = this.devices.get(deviceId);
    if (!dev) {
      dev = this.createDeviceState(deviceId);
      this.devices.set(deviceId, dev);
      this.broadcastDeviceInfo(dev);
    }
    Object.assign(dev, patch);
  }

  private updateBandpower(deviceId: string, band: string, value: number): void {
    // G0: mutate state and mark dirty; flushFrame() emits one broadcast per
    // device per tick instead of one per band per message.
    if (deviceId === 'all') {
      if (!this.lastAllBandpower) this.lastAllBandpower = {};
      (this.lastAllBandpower as Record<string, number>)[band] = value;
      this.bandpowerDirty.add('all');
      return;
    }
    let dev = this.devices.get(deviceId);
    if (!dev) {
      dev = this.createDeviceState(deviceId);
      this.devices.set(deviceId, dev);
      this.broadcastDeviceInfo(dev);
    }
    if (!dev.bandpower) dev.bandpower = { theta: 0, alpha: 0, beta: 0, gamma: 0 };
    (dev.bandpower as Record<string, number>)[band] = value;
    this.bandpowerDirty.add(deviceId);
  }

  private updateSync(pairKey: string, metric: string, band: string, value: number): void {
    let pair = this.syncPairs.find((p) => p.devices.join('_') === pairKey);
    if (!pair) {
      const ids = pairKey.split('_');
      pair = { devices: [ids[0], ids[1]] as [string, string], plv: {}, wpli: {}, coherence: {} };
      this.syncPairs.push(pair);
    }
    const target = metric === 'plv' ? pair.plv : metric === 'wpli' ? pair.wpli : pair.coherence;
    target[band] = value;
    // G0: mark dirty; one sync.matrix broadcast per tick, not per value.
    this.syncDirty = true;
  }

  private resolveShortId(shortId: string): string {
    // shortId is last 6 chars of MAC without colons, e.g. "df3461"
    // Find matching MAC in DEVICE_REGISTRY
    for (const mac of Object.keys(DEVICE_REGISTRY)) {
      const normalized = mac.replace(/:/g, '').toLowerCase();
      if (normalized.endsWith(shortId.toLowerCase())) return mac;
    }
    return shortId; // fallback
  }

  private updateDeviceStats(
    deviceId: string,
    field: 'packetsReceived' | 'packetsLost' | 'packetLossPercent' | 'effectiveSampleRate',
    value: number,
  ): void {

    let dev = this.devices.get(deviceId);
    if (!dev) {
      dev = this.createDeviceState(deviceId);
      this.devices.set(deviceId, dev);
      this.broadcastDeviceInfo(dev);
    }
    dev.stats = { ...dev.stats, [field]: value };
    this.wss.broadcast({ type: 'device.stats', deviceId, ...dev.stats });
  }

  private broadcastDeviceInfo(dev: DeviceState): void {
    this.wss.broadcast({
      type: 'device.info',
      deviceId: dev.deviceId,
      serial: dev.serial,
      macShort: dev.macShort,
      name: dev.name,
      color: dev.color,
      status: dev.status,
    });
  }
}
