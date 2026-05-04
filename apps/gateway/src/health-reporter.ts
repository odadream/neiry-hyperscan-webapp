// G-C: HealthReporter — periodic gateway.health.v1 emit + JSONL append.
//
// Pulls stats from FrameClock, Unifier, GatewayWebSocketServer, SystemMonitor
// once per `intervalMs` (default 1 s). Broadcasts the snapshot as a P0 WS
// message (priority class is configured in classifyWsOutboundPriority) and
// appends one JSON line per tick to var/logs/gateway/run-<ISO>.jsonl.
//
// G-C.5: optional `GatewayDegradationController` (injected) runs once per
// health tick after computing p2Delta and before advancing QoS baselines.

import { mkdir, open, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import type { FrameClock } from './frame-clock.js';
import type { GatewayDegradationController } from './gateway-degradation.js';
import type { SystemMonitor, ESP32BridgeInfo } from './system-monitor.js';
import type { Unifier } from './unifier.js';
import type { GatewayWebSocketServer, WSMessage } from './websocket-server.js';

export interface GatewayHealthV1 extends WSMessage {
  type: 'gateway.health.v1';
  ts: number;
  uptimeMs: number;
  fps: { target: number; actual: number; jitterMs: number; ticks: number };
  ws: {
    clientCount: number;
    maxBufferedBytes: number;
    queuedP1: number;
    queuedP2: number;
  };
  qos: { p0Dropped: number; p2Dropped: number; p1Coalesced: number };
  devices: { id: string; lastBandpowerMs: number | null; lastSyncMs: number | null }[];
  espNodes: {
    id: string;
    healthy: boolean;
    silenceMs: number | null;
    discovered: number | null;
    connected: number | null;
    controlPort: number;
    /** EEG packets counted by esp32-bridge HealthMonitor (merged into fleet status). */
    packets?: number | null;
    /** From firmware `bridge.ready` → esp32-bridge /health (null on old firmware). */
    firmwareVersion?: string | null;
    /** True after `bridge.ready` parsed (serial path alive). */
    bridgeReady?: boolean | null;
    /** Edge registry label derived from efuse/BLE MAC (null if unknown). */
    edgeRegistryLabel?: string | null;
    /** True when registry label ≠ ESP32_MODULE_ID (USB swap). */
    edgeMismatch?: boolean | null;
  }[];
  /** UDP OSC ingress bound on 127.0.0.1 (bandpower / compact DSP path). */
  osc: {
    listenPort: number;
    datagrams: number;
    lastDatagramMs: number | null;
    silenceMs: number | null;
  };
  mode: 'normal' | 'degraded';
  /** G-C.5: hysteresis-applied pipeline + transport knobs (independent of `mode`). */
  degradation: {
    active: boolean;
    nominalFpsTarget: number;
    effectiveFrameRateHz: number;
  };
  /** Present on JSONL lines when NEIRY_RUN_ID is set (cold-start cycle tagging). */
  runId?: string;
}

export interface HealthReporterOptions {
  /** Snapshot OSC UDP listener (datagrams / silence). */
  getOscIngress?: () => {
    listenPort: number;
    datagrams: number;
    lastDatagramMs: number | null;
    silenceMs: number | null;
  };
  /** Tick period for emit + log append. */
  intervalMs?: number;
  /**
   * Directory for `run-<iso>.jsonl`. Relative paths are resolved against the
   * Gateway process cwd. Default: `var/logs/gateway` from the repo root.
   */
  logDir?: string;
  /** Skip JSONL writing (still emits WS). For headless gates / read-only filesystems. */
  disableLog?: boolean;
  /** G-C.5: when set, `tick()` drives auto-degrade / recovery on this controller. */
  degradation?: GatewayDegradationController | null;
}

const DEFAULT_INTERVAL_MS = 1000;
/** Threshold for `mode = degraded`: actualFps below 80% of target. */
const DEGRADED_FPS_RATIO = 0.8;
/** Threshold for `mode = degraded`: > N P2 drops in a single interval. */
const DEGRADED_P2_DROP_RATE = 100;

export class HealthReporter {
  private intervalMs: number;
  private logDir: string;
  private disableLog: boolean;
  private readonly degradation: GatewayDegradationController | null;
  private readonly getOscIngress: HealthReporterOptions['getOscIngress'];

  private interval: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  private logHandle: FileHandle | null = null;
  private logPath: string | null = null;

  /** Last seen QoS counters — used to compute per-interval p2 drop rate. */
  private lastQosP2 = 0;
  private lastQosP0 = 0;
  private lastQosP1Coalesced = 0;

  constructor(
    private readonly frameClock: FrameClock | null,
    private readonly unifier: Unifier,
    private readonly wss: GatewayWebSocketServer,
    private readonly sysmon: SystemMonitor | null,
    opts: HealthReporterOptions = {},
  ) {
    this.intervalMs = Math.max(100, opts.intervalMs ?? DEFAULT_INTERVAL_MS);
    this.disableLog = opts.disableLog ?? false;
    this.logDir = opts.logDir ?? join('var', 'logs', 'gateway');
    this.degradation = opts.degradation ?? null;
    this.getOscIngress = opts.getOscIngress;
  }

  async start(): Promise<void> {
    if (this.interval) return;
    this.startedAt = Date.now();

    if (!this.disableLog) {
      const absDir = resolve(this.logDir);
      try {
        await mkdir(absDir, { recursive: true });
        const iso = new Date().toISOString().replace(/[:.]/g, '-');
        this.logPath = join(absDir, `run-${iso}.jsonl`);
        this.logHandle = await open(this.logPath, 'a');
        const rid = process.env.NEIRY_RUN_ID?.trim();
        if (rid && this.logHandle) {
          const meta = { _meta: true, runId: rid, logPath: this.logPath, ts: Date.now() };
          await this.logHandle.write(JSON.stringify(meta) + '\n');
        }
      } catch (err) {
        console.error('[HealthReporter] failed to open log file, JSONL disabled:', err);
        this.logHandle = null;
        this.logPath = null;
      }
    }

    // Snapshot QoS baseline so the first delta is meaningful.
    const qos = this.wss.getTransportQoSCounters();
    this.lastQosP0 = qos.p0Dropped;
    this.lastQosP2 = qos.p2Dropped;
    this.lastQosP1Coalesced = qos.p1Coalesced;

    this.interval = setInterval(() => {
      void this.tick();
    }, this.intervalMs);

    console.log(
      `[HealthReporter] started, interval=${this.intervalMs}ms, ` +
        `log=${this.logPath ?? '(disabled)'}`,
    );
  }

  async stop(): Promise<void> {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    if (this.logHandle) {
      try {
        await this.logHandle.close();
      } catch (err) {
        console.error('[HealthReporter] log close error:', err);
      }
      this.logHandle = null;
    }
  }

  /** Last log file path, for tests / smoke. */
  getLogPath(): string | null {
    return this.logPath;
  }

  private async tick(): Promise<void> {
    const payload = this.buildPayload();
    try {
      this.wss.broadcast(payload);
    } catch (err) {
      console.error('[HealthReporter] broadcast error:', err);
    }
    if (this.logHandle) {
      try {
        const rid = process.env.NEIRY_RUN_ID?.trim();
        const forLog = rid ? { ...payload, runId: rid } : payload;
        await this.logHandle.write(JSON.stringify(forLog) + '\n');
      } catch (err) {
        console.error('[HealthReporter] log write error:', err);
      }
    }
  }

  private buildPayload(): GatewayHealthV1 {
    const now = Date.now();
    const fpsStats = this.frameClock?.getStats();
    const wsMetrics = this.wss.getOutboundMetrics();
    const qos = this.wss.getTransportQoSCounters();
    const sysStatus = this.sysmon?.getStatus();
    const freshness = this.unifier.getDeviceFreshness(now);

    const p2Delta = qos.p2Dropped - this.lastQosP2;
    const nominalFps = this.unifier.getNominalFrameRateHz();
    const fpsActual = fpsStats?.actualFps ?? 0;
    // Heuristic `mode` uses **nominal** target so halving the clock under G-C.5
    // does not mask sustained under-performance vs the operator-configured rate.
    const degradedFps = nominalFps > 0 && fpsActual < nominalFps * DEGRADED_FPS_RATIO;
    const degradedDrops = p2Delta > DEGRADED_P2_DROP_RATE;
    const mode: 'normal' | 'degraded' = degradedFps || degradedDrops ? 'degraded' : 'normal';

    const degradation = this.degradation
      ? this.degradation.tick({ actualFps: fpsActual, p2Delta })
      : {
          active: false,
          nominalFpsTarget: nominalFps,
          effectiveFrameRateHz: fpsStats?.rateHz ?? nominalFps,
        };

    this.lastQosP0 = qos.p0Dropped;
    this.lastQosP2 = qos.p2Dropped;
    this.lastQosP1Coalesced = qos.p1Coalesced;

    const espNodes: GatewayHealthV1['espNodes'] = (sysStatus?.esp32_bridges ?? []).map(
      (b: ESP32BridgeInfo) => ({
        id: b.id,
        healthy: b.healthy,
        silenceMs: b.silenceMs ?? null,
        discovered: b.discovered ?? null,
        connected: b.connected ?? null,
        controlPort: b.controlPort,
        packets: b.packets ?? null,
        firmwareVersion: b.firmwareVersion ?? null,
        bridgeReady: b.bridgeReady ?? null,
        edgeRegistryLabel: b.edgeRegistryLabel ?? null,
        edgeMismatch: b.edgeMismatch ?? null,
      }),
    );

    const oscListen = Number(process.env.GATEWAY_OSC_PORT) || 7002;
    const osc = this.getOscIngress
      ? this.getOscIngress()
      : {
          listenPort: oscListen,
          datagrams: 0,
          lastDatagramMs: null,
          silenceMs: null,
        };

    return {
      type: 'gateway.health.v1',
      ts: now,
      uptimeMs: this.startedAt ? now - this.startedAt : 0,
      fps: {
        target: fpsStats?.rateHz ?? nominalFps,
        actual: fpsActual,
        jitterMs: fpsStats?.jitterMs ?? 0,
        ticks: fpsStats?.ticks ?? 0,
      },
      ws: wsMetrics,
      qos: {
        p0Dropped: qos.p0Dropped,
        p2Dropped: qos.p2Dropped,
        p1Coalesced: qos.p1Coalesced,
      },
      devices: freshness,
      espNodes,
      osc,
      mode,
      degradation,
    };
  }
}
