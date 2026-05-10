// Unifies all data sources into a single state and broadcasts diffs via WebSocket.

import type { EEGSample } from './downsampler.js';
import type { OSCMessage } from './osc-listener.js';
import type { SystemStatus } from './system-monitor.js';
import type { BridgeIngressContext, GatewayWebSocketServer, WSMessage } from './websocket-server.js';
import type { WebSocket } from 'ws';
import { CommandExecutor, type IngressDeviceRow } from './command-executor.js';
import { DEVICE_REGISTRY, DEVICE_SERIALS } from 'neiry-ble-core';
import {
  FrameAssembler,
  type DeviceStatus,
  type SyncPairInput,
} from './frame-assembler.js';
import { FrameClock } from './frame-clock.js';
import { runSystemReboot } from './system-reboot.js';
import type { CycleRecorder } from './cycle-recorder.js';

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
  /** Last writer for connectionState / module binding (ESP wins over OSC/CLI). */
  source?: 'esp32' | 'cli' | 'osc';
  /** ESP32_MODULE_ID when `source === 'esp32'`. */
  moduleId?: string;
}

export interface SyncPair {
  devices: [string, string];
  plv: Record<string, number>;
  wpli: Record<string, number>;
  coherence: Record<string, number>;
  /** Bandpower-dominance rhythm agreement (DSP ``rhythm_match`` metric). */
  rhythmMatch: Record<string, number>;
}

export interface UnifierOptions {
  /** G-A: when true, broadcast td.frame.v1 and suppress legacy
   *  dsp.bandpower / sync.matrix. Other channels (device.eeg, device.battery,
   *  device.state, device.stats, device.info, system.status, command.ack)
   *  are unaffected. */
  frameMode?: boolean;
  /** G-A FrameClock target rate. Default 30 Hz. */
  frameRateHz?: number;
  /**
   * G-A: which sync metric `td.frame.v1.sync` exposes (key into DSP pair payloads).
   * Default `rhythm_match` matches current dsp-engine `sync.metrics` lab config.
   */
  frameSyncMetric?: string;
  /** Optional cold-start cycle recorder (NEIRY_RUN_ID). */
  cycleRecorder?: CycleRecorder | null;
}

export class Unifier {
  private devices = new Map<string, DeviceState>();
  private syncPairs: SyncPair[] = [];
  private systemStatus: SystemStatus | null = null;
  private eegFlushInterval?: ReturnType<typeof setInterval>;
  // G0 (legacy): coalesce per-message OSC updates into one broadcast per
  // frame tick. Without this, 30 Hz × 12 devices × 4 bands floods the WS
  // layer. Only used when frameMode === false.
  private frameInterval?: ReturnType<typeof setInterval>;
  private bandpowerDirty = new Set<string>();
  private syncDirty = false;

  // G-C: per-device freshness of the latest bandpower / sync update,
  // exposed via getDeviceFreshness for HealthReporter.
  private lastBandpowerAtByDevice = new Map<string, number>();
  private lastSyncAtByDevice = new Map<string, number>();

  // G-A: frame pipeline (active when frameMode === true).
  private readonly frameMode: boolean;
  private readonly frameRateHz: number;
  private frameClock?: FrameClock;
  private assembler?: FrameAssembler;
  /** True while processing one UDP OSC datagram — defers assembler writes. */
  private oscInBatch = false;

  /** G-D D-4: periodic full sync matrix for Dashboard v3 (5 Hz). */
  private syncMatrixInterval?: ReturnType<typeof setInterval>;

  private readonly cycleRecorder: CycleRecorder | null;

  constructor(
    private wss: GatewayWebSocketServer,
    private executor: CommandExecutor,
    opts: UnifierOptions = {},
  ) {
    this.cycleRecorder = opts.cycleRecorder ?? null;
    this.frameMode = opts.frameMode ?? false;
    this.frameRateHz = Math.max(1, Math.floor(opts.frameRateHz ?? 30));
    if (this.frameMode) {
      const syncMetric =
        typeof opts.frameSyncMetric === 'string' && opts.frameSyncMetric.length > 0
          ? opts.frameSyncMetric
          : 'rhythm_match';
      this.assembler = new FrameAssembler({
        fpsTarget: this.frameRateHz,
        syncMetric,
      });
    }
  }

  start(): void {
    // Flush EEG buffers every 200ms (~5 Hz WebSocket updates)
    this.eegFlushInterval = setInterval(() => this.flushEEG(), 200);
    this.syncMatrixInterval = setInterval(() => this.emitSyncMatrixV1(), 200);
    if (this.frameMode) {
      this.frameClock = new FrameClock(this.frameRateHz);
      this.frameClock.start(() => this.emitFrame());
    } else {
      const frameMs = Number(process.env.GATEWAY_FRAME_INTERVAL_MS) || 33;
      this.frameInterval = setInterval(() => this.flushFrame(), frameMs);
    }
  }

  stop(): void {
    if (this.eegFlushInterval) clearInterval(this.eegFlushInterval);
    if (this.syncMatrixInterval) clearInterval(this.syncMatrixInterval);
    if (this.frameInterval) clearInterval(this.frameInterval);
    this.frameClock?.stop();
  }

  isFrameMode(): boolean {
    return this.frameMode;
  }

  getFrameClockStats(): ReturnType<FrameClock['getStats']> | null {
    return this.frameClock ? this.frameClock.getStats() : null;
  }

  /** G-C: HealthReporter needs the FrameClock instance for its `getStats()`. */
  getFrameClock(): FrameClock | null {
    return this.frameClock ?? null;
  }

  /** G-C.5: nominal `GATEWAY_FRAME_RATE_HZ` (before any runtime halving). */
  getNominalFrameRateHz(): number {
    return this.frameRateHz;
  }

  /**
   * G-C.5: apply or clear auto-degradation (frame rate, sync density, WS P2).
   * No-op when not in frame mode.
   */
  applyPipelineDegradation(active: boolean): void {
    if (!this.frameMode || !this.frameClock || !this.assembler) return;
    if (active) {
      const half = Math.max(1, Math.floor(this.frameRateHz / 2));
      this.frameClock.setRateHz(half);
      this.assembler.setFpsTarget(half);
      this.assembler.setSyncBandsReduced(true);
      this.wss.setGc55TransportDegraded(true);
    } else {
      this.frameClock.setRateHz(this.frameRateHz);
      this.assembler.setFpsTarget(this.frameRateHz);
      this.assembler.setSyncBandsReduced(false);
      this.wss.setGc55TransportDegraded(false);
    }
  }

  /**
   * G-C: per-device freshness for HealthReporter. `null` means no value
   * has ever been seen for that channel (vs 0 = updated this tick).
   */
  getDeviceFreshness(now: number = Date.now()): {
    id: string;
    lastBandpowerMs: number | null;
    lastSyncMs: number | null;
  }[] {
    const result: {
      id: string;
      lastBandpowerMs: number | null;
      lastSyncMs: number | null;
    }[] = [];
    for (const [id] of this.devices) {
      const bpAt = this.lastBandpowerAtByDevice.get(id);
      const syncAt = this.lastSyncAtByDevice.get(id);
      result.push({
        id,
        lastBandpowerMs: bpAt === undefined ? null : Math.max(0, now - bpAt),
        lastSyncMs: syncAt === undefined ? null : Math.max(0, now - syncAt),
      });
    }
    return result;
  }

  /** Called by OSCListener before each UDP datagram's messages. */
  oscBatchStart(): void {
    if (this.frameMode) this.oscInBatch = true;
  }

  /** Called by OSCListener after each UDP datagram — flush assembler once. */
  oscBatchEnd(): void {
    if (!this.frameMode) return;
    this.oscInBatch = false;
    if (!this.assembler) return;
    for (const [, dev] of this.devices) {
      if (dev.bandpower) {
        this.assembler.noteBandpower(dev.deviceId, { ...dev.bandpower });
      }
    }
    this.refreshAssemblerSync();
  }

  /** G-A: build one td.frame.v1 from the assembler and broadcast. */
  private emitFrame(): void {
    if (!this.assembler) return;
    const frame = this.assembler.buildFrame();
    if (!frame) return;
    this.wss.broadcast(frame as unknown as WSMessage);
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
    // G-B: one JSON payload per tick (DSP opt-in) replaces expanded bundle on wire.
    if (addr === '/neiry/compact/v1' && typeof args[0] === 'string') {
      this.applyCompactGatewayJson(args[0]);
      return;
    }

    // G-D D-4: DSP JSON contracts (string payload on dedicated OSC addresses).
    const qualityV1 = addr.match(/^\/neiry\/([^/]+)\/quality\.v1$/);
    if (qualityV1 && typeof args[0] === 'string') {
      const parsed = this.parseOscJsonBlob(args[0]);
      if (parsed) {
        const shortId = qualityV1[1];
        const deviceId = this.resolveOscDeviceId(shortId);
        const ch = parsed.channels;
        if (ch && typeof ch === 'object' && !Array.isArray(ch)) {
          this.wss.broadcast({
            type: 'device.quality.v1',
            deviceId,
            channels: ch as Record<string, 'good' | 'fair' | 'bad'>,
            notOnHead: Boolean(parsed.notOnHead),
            ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now(),
          });
        }
      }
      return;
    }
    const artifactV1 = addr.match(/^\/neiry\/([^/]+)\/artifact\.v1$/);
    if (artifactV1 && typeof args[0] === 'string') {
      const parsed = this.parseOscJsonBlob(args[0]);
      if (parsed) {
        const deviceId = this.resolveOscDeviceId(artifactV1[1]);
        const events = parsed.events;
        if (Array.isArray(events)) {
          this.wss.broadcast({
            type: 'device.artifacts.v1',
            deviceId,
            events: events as {
              kind: string;
              channels: string[];
              ts: number;
              durationMs: number;
              amplitude: number;
            }[],
          });
        }
      }
      return;
    }
    const impedanceV1 = addr.match(/^\/neiry\/([^/]+)\/impedance\.v1$/);
    if (impedanceV1 && typeof args[0] === 'string') {
      const parsed = this.parseOscJsonBlob(args[0]);
      if (parsed) {
        const deviceId = this.resolveOscDeviceId(impedanceV1[1]);
        const ch = parsed.channels;
        if (ch && typeof ch === 'object' && !Array.isArray(ch)) {
          let dev = this.devices.get(deviceId);
          if (!dev) {
            dev = this.createDeviceState(deviceId);
            this.devices.set(deviceId, dev);
            this.broadcastDeviceInfo(dev);
          }
          const flat: Record<string, number> = {};
          for (const [k, v] of Object.entries(ch as Record<string, unknown>)) {
            if (typeof v === 'number') flat[k] = v;
          }
          dev.impedance = flat;
          this.wss.broadcast({
            type: 'device.impedance.v1',
            deviceId,
            channels: flat,
            ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now(),
          });
        }
      }
      return;
    }
    if (addr === '/neiry/session.v1' && typeof args[0] === 'string') {
      const parsed = this.parseOscJsonBlob(args[0]);
      if (parsed) {
        const devicesRaw = parsed.devices;
        const devices = Array.isArray(devicesRaw)
          ? devicesRaw.filter((d): d is string => typeof d === 'string').map((d) => d.toLowerCase())
          : [];
        this.wss.broadcast({
          type: 'session.status.v1',
          sessionId:
            parsed.sessionId === null
              ? null
              : typeof parsed.sessionId === 'string'
                ? parsed.sessionId
                : null,
          recording: Boolean(parsed.recording),
          startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : null,
          path: typeof parsed.path === 'string' ? parsed.path : null,
          devices,
          ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now(),
        });
      }
      return;
    }
    const calibV1 = addr.match(/^\/neiry\/calibration\/([^/]+)\.v1$/);
    if (calibV1 && typeof args[0] === 'string') {
      const parsed = this.parseOscJsonBlob(args[0]);
      if (parsed) {
        const rawId =
          typeof parsed.deviceId === 'string'
            ? parsed.deviceId
            : this.resolveOscDeviceId(calibV1[1]);
        const deviceId = rawId.toLowerCase();
        const stateRaw = parsed.state;
        const state =
          stateRaw === 'idle' ||
          stateRaw === 'running' ||
          stateRaw === 'done' ||
          stateRaw === 'failed'
            ? stateRaw
            : 'idle';
        const baseline = parsed.baseline;
        const flatBaseline =
          baseline && typeof baseline === 'object' && !Array.isArray(baseline)
            ? (Object.fromEntries(
                Object.entries(baseline as Record<string, unknown>).filter(
                  (e): e is [string, number] => typeof e[1] === 'number',
                ),
              ) as Record<string, number>)
            : undefined;
        this.wss.broadcast({
          type: 'calibration.status.v1',
          deviceId,
          state,
          progress: typeof parsed.progress === 'number' ? parsed.progress : 0,
          ...(flatBaseline ? { baseline: flatBaseline } : {}),
          ...(typeof parsed.message === 'string' ? { message: parsed.message } : {}),
          ts: typeof parsed.ts === 'number' ? parsed.ts : Date.now(),
        });
      }
      return;
    }

    // Battery: /neiry/status/<id>/battery
    const batteryMatch = addr.match(/^\/neiry\/status\/([^/]+)\/battery$/);
    if (batteryMatch && typeof args[0] === 'number') {
      const shortId = batteryMatch[1];
      const deviceId = this.resolveOscDeviceId(shortId);
      this.updateDevice(deviceId, { battery: args[0] });
      if (!this.frameMode) {
        this.wss.broadcast({ type: 'device.battery', deviceId, level: args[0] });
      }
      return;
    }

    // Connection: /neiry/status/<id>/connected  (CLI batterySender: 1 = link up, 0 = down)
    // Must NOT map 1.0 → streaming — use the dedicated /streaming address for EEG flow.
    const connMatch = addr.match(/^\/neiry\/status\/([^/]+)\/connected$/);
    if (connMatch && typeof args[0] === 'number') {
      const shortId = connMatch[1];
      const deviceId = this.resolveOscDeviceId(shortId);
      const state = args[0] > 0.5 ? 'connected' : 'disconnected';
      this.updateDevice(deviceId, { connectionState: state }, { source: 'osc' });
      if (!this.frameMode) {
        this.emitDeviceState(deviceId);
      }
      return;
    }

    const streamMatch = addr.match(/^\/neiry\/status\/([^/]+)\/streaming$/);
    if (streamMatch && typeof args[0] === 'number') {
      const shortId = streamMatch[1];
      const deviceId = this.resolveOscDeviceId(shortId);
      const streaming = args[0] > 0.5;
      this.updateDevice(
        deviceId,
        { connectionState: streaming ? 'streaming' : 'connected' },
        { source: 'osc' },
      );
      if (!this.frameMode) {
        this.emitDeviceState(deviceId);
      }
      return;
    }

    // Stats: /neiry/status/<id>/packets_received, /packet_loss_percent, /sample_rate
    const packetsMatch = addr.match(/^\/neiry\/status\/([^/]+)\/packets_received$/);
    if (packetsMatch && typeof args[0] === 'number') {

      const shortId = packetsMatch[1];
      const deviceId = this.resolveOscDeviceId(shortId);
      this.updateDeviceStats(deviceId, 'packetsReceived', args[0]);
      return;
    }

    const lossMatch = addr.match(/^\/neiry\/status\/([^/]+)\/packet_loss_percent$/);
    if (lossMatch && typeof args[0] === 'number') {

      const shortId = lossMatch[1];
      const deviceId = this.resolveOscDeviceId(shortId);
      this.updateDeviceStats(deviceId, 'packetLossPercent', args[0]);
      return;
    }

    const rateMatch = addr.match(/^\/neiry\/status\/([^/]+)\/sample_rate$/);
    if (rateMatch && typeof args[0] === 'number') {

      const shortId = rateMatch[1];
      const deviceId = this.resolveOscDeviceId(shortId);
      this.updateDeviceStats(deviceId, 'effectiveSampleRate', args[0]);
      return;
    }

    // Bandpower: /neiry/<id>/theta ... /gamma
    const bpMatch = addr.match(/^\/neiry\/([^/]+)\/(theta|alpha|beta|gamma)$/);
    if (bpMatch && typeof args[0] === 'number') {
      const shortId = bpMatch[1];
      const band = bpMatch[2] as 'theta' | 'alpha' | 'beta' | 'gamma';
      const deviceId = shortId === 'all' ? 'all' : this.resolveOscDeviceId(shortId);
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
  onBridgeEvent(ctx: BridgeIngressContext): void {
    const event = ctx.event;
    const edgeModuleId = ctx.moduleId;
    const eventType = String(event.type ?? '');
    const maybeMac = typeof event.deviceMac === 'string' ? event.deviceMac : '';
    const deviceId = maybeMac ? maybeMac.toLowerCase() : '';

    if (eventType === 'device.connected' && deviceId) {
      this.updateDevice(deviceId, { connectionState: 'connected' }, { source: 'esp32', moduleId: edgeModuleId });
      this.emitDeviceState(deviceId);
      return;
    }

    if (eventType === 'device.disconnected' && deviceId) {
      this.updateDevice(deviceId, { connectionState: 'disconnected', bandpower: null }, { source: 'esp32', moduleId: edgeModuleId });
      this.assembler?.forgetDevice(deviceId);
      // Remove sync pairs involving this device so td.frame.v1 does not
      // carry stale cross-device metrics for a disconnected headset.
      this.syncPairs = this.syncPairs.filter((p) => p.devices[0] !== deviceId && p.devices[1] !== deviceId);
      this.emitDeviceState(deviceId);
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
        this.updateDevice(deviceId, { connectionState: mapped }, { source: 'esp32', moduleId: edgeModuleId });
        this.emitDeviceState(deviceId);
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
    // Send device.info, state, battery, stats for all known devices.
    // Bandpower / sync ride a different channel depending on frameMode.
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
        ...(dev.source ? { source: dev.source } : {}),
        ...(dev.moduleId ? { moduleId: dev.moduleId } : {}),
      });
      if (dev.battery !== null) {
        this.wss.sendTo(ws, { type: 'device.battery', deviceId: dev.deviceId, level: dev.battery });
      }
      this.wss.sendTo(ws, { type: 'device.stats', deviceId: dev.deviceId, ...dev.stats });
      if (!this.frameMode && dev.bandpower) {
        this.wss.sendTo(ws, { type: 'dsp.bandpower', deviceId: dev.deviceId, ...dev.bandpower });
      }
    }
    if (this.frameMode && this.assembler) {
      // G-A: one-shot full snapshot frame so a freshly connected client
      // sees current bandpower + sync + full status without waiting for
      // changes (statusDelta is normally a real diff).
      const snap = this.assembler.buildFullSnapshot();
      if (snap) {
        this.wss.sendTo(ws, snap as unknown as WSMessage);
      }
    } else if (this.syncPairs.length > 0) {
      // Legacy path: send sync as standalone matrix.
      this.wss.sendTo(ws, { type: 'sync.matrix', pairs: this.syncPairs });
    }
    // Send system status if available
    if (this.systemStatus) {
      this.wss.sendTo(ws, { type: 'system.status', ...this.systemStatus });
    }
  }

  /** Snapshot for Gateway `start_all` / `stop_all` → ESP32 bridge HTTP relay. */
  getIngressSnapshot(): IngressDeviceRow[] {
    return Array.from(this.devices.values()).map((d) => ({
      deviceId: d.deviceId,
      connectionState: d.connectionState,
      source: d.source,
      moduleId: d.moduleId,
    }));
  }

  // --- Commands from dashboard ---
  async onCommand(msg: WSMessage): Promise<void> {
    console.log('[Unifier] Command received:', msg);
    const raw = msg as Record<string, unknown>;
    const action = String(raw.action ?? '');
    const deviceId = typeof raw.deviceId === 'string' ? raw.deviceId : undefined;
    const id = typeof raw.id === 'string' ? raw.id : undefined;
    const params =
      raw.params && typeof raw.params === 'object'
        ? (raw.params as Record<string, unknown>)
        : undefined;
    const scope = typeof raw.scope === 'string' ? raw.scope : undefined;

    if (scope === 'system' && action === 'reboot') {
      void runSystemReboot(this.wss, this.executor).catch((err) => {
        console.error('[Unifier] system reboot failed:', err);
      });
      this.wss.broadcast({
        type: 'command.ack',
        action,
        status: 'success',
        message: 'Reboot sequence started',
        ...(id ? { id } : {}),
        scope: 'system',
      });
      void this.cycleRecorder?.stampCommandAck({
        id,
        scope: 'system',
        action,
        status: 'success',
        message: 'Reboot sequence started',
      });
      return;
    }

    const result = scope
      ? await this.executor.executeScoped({
          scope: scope as 'global' | 'device' | 'session' | 'calibration' | 'system' | 'fleet',
          action,
          deviceId,
          params,
          id,
        })
      : await this.executor.execute(action, deviceId);

    this.wss.broadcast({
      type: 'command.ack',
      action,
      status: result.success ? 'success' : 'error',
      message: result.message,
      ...(id ? { id } : {}),
      ...(scope ? { scope } : {}),
    });
    void this.cycleRecorder?.stampCommandAck({
      id,
      scope,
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

  private updateDevice(
    deviceId: string,
    patch: Partial<DeviceState>,
    ingress?: { source: 'esp32' | 'cli' | 'osc'; moduleId?: string },
  ): void {
    let dev = this.devices.get(deviceId);
    if (!dev) {
      dev = this.createDeviceState(deviceId);
      this.devices.set(deviceId, dev);
      this.broadcastDeviceInfo(dev);
    }

    let effective: Partial<DeviceState> = { ...patch };
    if (effective.connectionState !== undefined && ingress) {
      if (dev.source === 'esp32' && ingress.source !== 'esp32') {
        const { connectionState: _drop, ...rest } = effective;
        void _drop;
        effective = rest;
        if (Object.keys(effective).length === 0) {
          return;
        }
      } else {
        effective = {
          ...effective,
          source: ingress.source,
          ...(ingress.source === 'esp32' && ingress.moduleId ? { moduleId: ingress.moduleId } : {}),
        };
      }
    }

    Object.assign(dev, effective);

    // E3: when a device drops, purge its bandpower from the frame pipeline
    // and remove any sync pairs so the show does not carry stale data.
    if (dev.connectionState === 'disconnected') {
      dev.bandpower = null;
      this.assembler?.forgetDevice(deviceId);
      this.syncPairs = this.syncPairs.filter((p) => p.devices[0] !== deviceId && p.devices[1] !== deviceId);
    }

    this.noteAssemblerStatus(deviceId);
  }

  private emitDeviceState(deviceId: string): void {
    const dev = this.devices.get(deviceId);
    if (!dev) return;
    this.wss.broadcast({
      type: 'device.state',
      deviceId,
      state: dev.connectionState,
      rssi: dev.rssi,
      ...(dev.source ? { source: dev.source } : {}),
      ...(dev.moduleId ? { moduleId: dev.moduleId } : {}),
    });
  }

  private updateBandpower(deviceId: string, band: string, value: number): void {
    // G0: mutate state and mark dirty; flushFrame() emits one broadcast per
    // device per tick instead of one per band per message.
    if (deviceId === 'all') {
      if (!this.lastAllBandpower) this.lastAllBandpower = {};
      (this.lastAllBandpower as Record<string, number>)[band] = value;
      this.bandpowerDirty.add('all');
      // 'all' aggregate is not per-device; never feed FrameAssembler.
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
    this.lastBandpowerAtByDevice.set(deviceId, Date.now());
    // G-A: feed assembler once per UDP datagram (see oscBatchEnd) to avoid
    // O(bands × devices) work per OSC message inside a tight loop.
    if (this.assembler && !(this.frameMode && this.oscInBatch)) {
      this.assembler.noteBandpower(deviceId, { ...dev.bandpower });
    }
  }

  private updateSync(pairKey: string, metric: string, band: string, value: number): void {
    let pair = this.syncPairs.find((p) => p.devices.join('_') === pairKey);
    if (!pair) {
      const ids = pairKey.split('_');
      pair = {
        devices: [ids[0], ids[1]] as [string, string],
        plv: {},
        wpli: {},
        coherence: {},
        rhythmMatch: {},
      };
      this.syncPairs.push(pair);
    }
    const target =
      metric === 'plv'
        ? pair.plv
        : metric === 'wpli'
          ? pair.wpli
          : metric === 'coherence'
            ? pair.coherence
            : metric === 'rhythm_match'
              ? pair.rhythmMatch
              : pair.coherence;
    target[band] = value;
    // G0: mark dirty; one sync.matrix broadcast per tick, not per value.
    this.syncDirty = true;
    const now = Date.now();
    this.lastSyncAtByDevice.set(pair.devices[0], now);
    this.lastSyncAtByDevice.set(pair.devices[1], now);
    if (!(this.frameMode && this.oscInBatch)) {
      this.refreshAssemblerSync();
    }
  }

  private refreshAssemblerSync(): void {
    if (!this.assembler) return;
    const inputs: SyncPairInput[] = this.syncPairs.map((p) => ({
      devices: [p.devices[0], p.devices[1]],
      metrics: {
        plv: p.plv,
        wpli: p.wpli,
        coherence: p.coherence,
        rhythm_match: p.rhythmMatch,
      },
    }));
    this.assembler.noteSync(inputs);
  }

  private noteAssemblerStatus(deviceId: string): void {
    if (!this.assembler) return;
    const dev = this.devices.get(deviceId);
    if (!dev) return;
    const status: DeviceStatus = {
      state: dev.connectionState,
      battery: dev.battery,
      // No structured quality flag yet; keep stable token so dashboard can
      // render a placeholder until DSP feeds quality summaries explicitly.
      quality: dev.connectionState === 'streaming' ? 'ok' : 'unknown',
      rssi: dev.rssi,
      packetLossPercent: dev.stats.packetLossPercent,
      ...(dev.moduleId ? { moduleId: dev.moduleId } : {}),
      ...(dev.source ? { source: dev.source } : {}),
    };
    this.assembler.noteStatus(deviceId, status);
  }

  /**
   * G-B: `/neiry/compact/v1` single-string JSON from DSP (`osc.compact_gateway`).
   * Schema `{ v:1, ts?, devices:[{id,theta,alpha,beta,gamma,c?,y?,bat?}], avg?, sync? }`.
   */
  private applyCompactGatewayJson(raw: string): void {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      console.warn('[OSC] /neiry/compact/v1: invalid JSON');
      return;
    }
    if (!data || typeof data !== 'object') return;
    const root = data as Record<string, unknown>;
    if (root.v !== 1) return;
    const devices = root.devices;
    if (!Array.isArray(devices)) return;

    for (const row of devices) {
      if (!row || typeof row !== 'object') continue;
      const r = row as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim().toLowerCase() : '';
      if (!id) continue;
      for (const band of ['theta', 'alpha', 'beta', 'gamma'] as const) {
        if (typeof r[band] === 'number') {
          this.updateBandpower(id, band, r[band] as number);
        }
      }
      const cRaw = r.c ?? r.connected;
      const yRaw = r.y ?? r.streaming;
      const batRaw = r.bat ?? r.battery;
      const patch: Partial<DeviceState> = {};
      if (typeof batRaw === 'number') {
        patch.battery = batRaw;
      }
      if (
        typeof cRaw === 'number' ||
        typeof cRaw === 'boolean' ||
        typeof yRaw === 'number' ||
        typeof yRaw === 'boolean'
      ) {
        const c = typeof cRaw === 'number' ? cRaw > 0.5 : Boolean(cRaw);
        const y = typeof yRaw === 'number' ? yRaw > 0.5 : Boolean(yRaw);
        patch.connectionState = y ? 'streaming' : c ? 'connected' : 'disconnected';
      }
      if (Object.keys(patch).length > 0) {
        const ingress =
          patch.connectionState !== undefined ? ({ source: 'osc' } as const) : undefined;
        this.updateDevice(id, patch, ingress);
      }
    }

    const avg = root.avg ?? root.all;
    if (avg && typeof avg === 'object') {
      const a = avg as Record<string, unknown>;
      for (const band of ['theta', 'alpha', 'beta', 'gamma'] as const) {
        if (typeof a[band] === 'number') {
          this.updateBandpower('all', band, a[band] as number);
        }
      }
    }

    const syncArr = root.sync;
    if (Array.isArray(syncArr)) {
      for (const s of syncArr) {
        if (!s || typeof s !== 'object') continue;
        const m = s as Record<string, unknown>;
        const pairKey =
          typeof m.p === 'string' ? m.p : typeof m.pair === 'string' ? m.pair : '';
        const metric =
          typeof m.m === 'string' ? m.m : typeof m.metric === 'string' ? m.metric : 'plv';
        const band =
          typeof m.b === 'string' ? m.b : typeof m.band === 'string' ? m.band : '';
        const value = typeof m.v === 'number' ? m.v : undefined;
        if (pairKey && band && value !== undefined) {
          this.updateSync(pairKey, metric, band, value);
        }
      }
    }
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

  /** Parse minified JSON object from DSP OSC string argument. */
  private parseOscJsonBlob(raw: string): Record<string, unknown> | null {
    try {
      const v = JSON.parse(raw) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Map OSC path segment (label digit, MAC suffix, or full MAC) to canonical
   * dashboard `deviceId` (lowercase MAC with colons).
   */
  private resolveOscDeviceId(shortId: string): string {
    if (/^\d{1,2}$/.test(shortId)) {
      for (const [mac, entry] of Object.entries(DEVICE_REGISTRY)) {
        if (String(entry.color) === shortId) return mac.toLowerCase();
      }
    }
    const viaSuffix = this.resolveShortId(shortId);
    return viaSuffix.toLowerCase();
  }

  /** Dashboard v3 SyncGraph node ids match lab slot labels `1`..`12` (neiry-ble-core `color`). */
  private macToDashboardSlotLabel(deviceId: string): string {
    const e = DEVICE_REGISTRY[deviceId.toLowerCase()];
    if (e?.color) return String(e.color);
    return deviceId;
  }

  /** G-D D-4: mirror internal sync pair state to `sync.matrix.v1` for Cytoscape. */
  private emitSyncMatrixV1(): void {
    if (this.syncPairs.length === 0) return;
    const bands = ['theta', 'alpha', 'beta', 'gamma'] as const;
    const metrics = ['plv', 'wpli', 'coherence', 'rhythm_match'] as const;
    const pairs = this.syncPairs.map((p) => {
      const a = this.macToDashboardSlotLabel(p.devices[0]);
      const b = this.macToDashboardSlotLabel(p.devices[1]);
      const v: Record<string, number[]> = {};
      for (const m of metrics) {
        const src =
          m === 'plv'
            ? p.plv
            : m === 'wpli'
              ? p.wpli
              : m === 'coherence'
                ? p.coherence
                : p.rhythmMatch;
        v[m] = bands.map((band) => Number(src[band] ?? 0));
      }
      return { a, b, v };
    });
    this.wss.broadcast({
      type: 'sync.matrix.v1',
      ts: Date.now(),
      metrics: [...metrics],
      bands: [...bands],
      pairs,
    });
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
    // G-A: DSP bundles can carry dozens of OSC messages per tick; broadcasting
    // device.stats for each one floods the WS layer and starves FrameClock.
    // Stats remain in DeviceState for sendSnapshot; live UI can read from
    // td.frame.v1 statusDelta extensions in a future iteration.
    if (!this.frameMode) {
      this.wss.broadcast({ type: 'device.stats', deviceId, ...dev.stats });
    }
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
