// FrameAssembler — builds td.frame.v1 snapshots for the G-A frame pipeline.
//
// Receives notes from Unifier (bandpower / sync / status updates) and on
// each FrameClock tick assembles one frame snapshot following the
// docs/architecture/gateway-v2-tech-design.md §Output contracts shape.
//
// statusDelta semantics (Q2=b): only devices whose status changed since
// the previous tick are included. New WS clients receive a full snapshot
// via buildFullSnapshot().

export interface BandpowerValues {
  theta: number;
  alpha: number;
  beta: number;
  gamma: number;
}

export interface DeviceStatus {
  /** 'connected' | 'streaming' | 'connecting' | 'disconnected' */
  state: string;
  battery: number | null;
  /** Free-form quality flag, defaults to 'unknown'. */
  quality: string;
  /** BLE signal strength in dBm (null when unknown). */
  rssi?: number | null;
  /** Percentage of lost packets (0–100). */
  packetLossPercent?: number;
  /** ESP32_MODULE_ID when edge-owned. */
  moduleId?: string;
  /** Ingress that last wrote connection state (ESP preferred over OSC in Unifier). */
  source?: 'esp32' | 'cli' | 'osc';
}

export interface SyncPairInput {
  devices: [string, string];
  /** All metrics keyed by name (plv/wpli/coherence/rhythm_match). Each carries band->value. */
  metrics: Record<string, Record<string, number>>;
}

export interface TdFrameDevice {
  id: string;
  theta: number;
  alpha: number;
  beta: number;
  gamma: number;
}

export interface TdFrameSyncPair {
  a: string;
  b: string;
  v: number[];
}

export interface TdFrameSync {
  metric: string;
  bands: string[];
  pairs: TdFrameSyncPair[];
}

export interface TdFrameStatusEntry {
  id: string;
  state: string;
  battery: number | null;
  quality: string;
  rssi?: number | null;
  packetLossPercent?: number;
  moduleId?: string;
  source?: 'esp32' | 'cli' | 'osc';
}

export interface TdFrameV1 {
  type: 'td.frame.v1';
  frameId: number;
  ts: number;
  fpsTarget: number;
  devices: TdFrameDevice[];
  sync: TdFrameSync;
  statusDelta: TdFrameStatusEntry[];
}

const DEFAULT_BANDS = ['theta', 'alpha', 'beta', 'gamma'];

export interface FrameAssemblerOptions {
  fpsTarget: number;
  /** Preferred sync metric exposed in TdFrameSync. Default 'plv'. */
  syncMetric?: string;
  /** Bands order in TdFrameSync.pairs[i].v. Default theta/alpha/beta/gamma. */
  syncBands?: string[];
}

export class FrameAssembler {
  private bandpower = new Map<string, BandpowerValues>();
  private status = new Map<string, DeviceStatus>();
  private prevStatus = new Map<string, DeviceStatus>();
  private syncPairs: SyncPairInput[] = [];
  private nextFrameId = 1;
  private fpsTarget: number;
  private syncMetric: string;
  private syncBands: string[];
  /** Full band list from ctor / options; used when toggling G-C.5 sync reduction. */
  private readonly syncBandsFull: string[];

  constructor(opts: FrameAssemblerOptions) {
    this.fpsTarget = opts.fpsTarget;
    this.syncMetric = opts.syncMetric ?? 'plv';
    this.syncBandsFull = opts.syncBands ?? DEFAULT_BANDS;
    this.syncBands = [...this.syncBandsFull];
  }

  /** G-C.5: keep `td.frame.v1.fpsTarget` aligned with FrameClock after rate change. */
  setFpsTarget(hz: number): void {
    this.fpsTarget = Math.max(1, Math.floor(hz));
  }

  /**
   * G-C.5: under degradation, emit only one sync band (`theta`) in `pairs[].v`
   * instead of four — smaller WS payload and less client work.
   */
  setSyncBandsReduced(reduced: boolean): void {
    this.syncBands = reduced ? ['theta'] : [...this.syncBandsFull];
  }

  // --- Notes from Unifier ---------------------------------------------------

  noteBandpower(deviceId: string, bp: BandpowerValues): void {
    this.bandpower.set(deviceId, { ...bp });
  }

  noteSync(pairs: SyncPairInput[]): void {
    this.syncPairs = pairs.map((p) => ({
      devices: [p.devices[0], p.devices[1]],
      metrics: p.metrics,
    }));
  }

  noteStatus(deviceId: string, status: DeviceStatus): void {
    this.status.set(deviceId, { ...status });
  }

  /** Drop a device entirely (e.g., never seen but registered placeholder). */
  forgetDevice(deviceId: string): void {
    this.bandpower.delete(deviceId);
    this.status.delete(deviceId);
    this.prevStatus.delete(deviceId);
  }

  // --- Frame production -----------------------------------------------------

  /**
   * Build the next frame, or return null if there's nothing meaningful to
   * send (no device has reported bandpower yet).
   */
  buildFrame(): TdFrameV1 | null {
    if (this.bandpower.size === 0) {
      return null;
    }
    const frame: TdFrameV1 = {
      type: 'td.frame.v1',
      frameId: this.nextFrameId++,
      ts: Date.now(),
      fpsTarget: this.fpsTarget,
      devices: this.collectDevices(),
      sync: this.collectSync(),
      statusDelta: this.collectStatusDelta(),
    };
    return frame;
  }

  /**
   * Build a one-off frame containing the **full** status snapshot (as
   * statusDelta) for a freshly-connected client. Does not consume the
   * delta state, so the next regular tick still emits true deltas to
   * existing clients.
   */
  buildFullSnapshot(): TdFrameV1 | null {
    if (this.bandpower.size === 0 && this.status.size === 0) {
      return null;
    }
    return {
      type: 'td.frame.v1',
      frameId: this.nextFrameId++,
      ts: Date.now(),
      fpsTarget: this.fpsTarget,
      devices: this.collectDevices(),
      sync: this.collectSync(),
      statusDelta: this.collectFullStatus(),
    };
  }

  getSyncMetric(): string {
    return this.syncMetric;
  }

  // --- Internal helpers -----------------------------------------------------

  private collectDevices(): TdFrameDevice[] {
    const out: TdFrameDevice[] = [];
    for (const [id, bp] of this.bandpower.entries()) {
      out.push({ id, theta: bp.theta, alpha: bp.alpha, beta: bp.beta, gamma: bp.gamma });
    }
    return out;
  }

  private collectSync(): TdFrameSync {
    return {
      metric: this.syncMetric,
      bands: this.syncBands,
      pairs: this.syncPairs.map((pair) => {
        const m = pair.metrics[this.syncMetric] ?? {};
        return {
          a: pair.devices[0],
          b: pair.devices[1],
          v: this.syncBands.map((b) => (typeof m[b] === 'number' ? m[b] : 0)),
        };
      }),
    };
  }

  private collectStatusDelta(): TdFrameStatusEntry[] {
    const delta: TdFrameStatusEntry[] = [];
    for (const [id, cur] of this.status.entries()) {
      const prev = this.prevStatus.get(id);
      if (!prev || statusDiffers(prev, cur)) {
        delta.push({
          id,
          state: cur.state,
          battery: cur.battery,
          quality: cur.quality,
          ...(cur.rssi !== undefined ? { rssi: cur.rssi } : {}),
          ...(cur.packetLossPercent !== undefined ? { packetLossPercent: cur.packetLossPercent } : {}),
          ...(cur.moduleId ? { moduleId: cur.moduleId } : {}),
          ...(cur.source ? { source: cur.source } : {}),
        });
        this.prevStatus.set(id, { ...cur });
      }
    }
    return delta;
  }

  private collectFullStatus(): TdFrameStatusEntry[] {
    const out: TdFrameStatusEntry[] = [];
    for (const [id, cur] of this.status.entries()) {
      out.push({
        id,
        state: cur.state,
        battery: cur.battery,
        quality: cur.quality,
        ...(cur.rssi !== undefined ? { rssi: cur.rssi } : {}),
        ...(cur.packetLossPercent !== undefined ? { packetLossPercent: cur.packetLossPercent } : {}),
        ...(cur.moduleId ? { moduleId: cur.moduleId } : {}),
        ...(cur.source ? { source: cur.source } : {}),
      });
      this.prevStatus.set(id, { ...cur });
    }
    return out;
  }
}

function statusDiffers(a: DeviceStatus, b: DeviceStatus): boolean {
  return (
    a.state !== b.state ||
    a.battery !== b.battery ||
    a.quality !== b.quality ||
    a.rssi !== b.rssi ||
    a.packetLossPercent !== b.packetLossPercent ||
    a.moduleId !== b.moduleId ||
    a.source !== b.source
  );
}
