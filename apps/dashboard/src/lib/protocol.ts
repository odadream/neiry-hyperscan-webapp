// WebSocket message types matching gateway protocol.

export interface WSDeviceInfo {
  type: 'device.info';
  deviceId: string;
  serial: string;
  macShort: string;
  name: string;
  color: string;
  status: string;
}

export interface WSDeviceState {
  type: 'device.state';
  deviceId: string;
  state: 'disconnected' | 'connecting' | 'connected' | 'streaming';
  rssi: number | null;
  /** Set when Gateway merges ESP32 bridge vs OSC/CLI ingress. */
  source?: 'esp32' | 'cli' | 'osc';
  /** ESP32_MODULE_ID (E1, E2, …) when `source === 'esp32'`. */
  moduleId?: string;
}

export interface WSDeviceEEG {
  type: 'device.eeg';
  deviceId: string;
  ts: number;
  samples: Record<string, number[]>;
}

export interface WSDeviceStats {
  type: 'device.stats';
  deviceId: string;
  packetsReceived: number;
  packetsLost: number;
  packetLossPercent: number;
  effectiveSampleRate: number;
}

export interface WSDeviceBattery {
  type: 'device.battery';
  deviceId: string;
  level: number;
}

export interface WSDeviceImpedance {
  type: 'device.impedance';
  deviceId: string;
  channels: Record<string, number>;
  timestamp: number;
}

/**
 * Legacy bandpower / sync messages (gateway G0 path).
 * Active only when GATEWAY_V2_FRAME_MODE=false on Gateway. Kept as a type
 * for non-dashboard clients (TD legacy patch) — dashboard itself receives
 * `td.frame.v1` and ignores these.
 */
export interface WSDSPBandpower {
  type: 'dsp.bandpower';
  deviceId: string;
  theta: number;
  alpha: number;
  beta: number;
  gamma: number;
}

export interface WSSyncMatrix {
  type: 'sync.matrix';
  pairs: {
    devices: [string, string];
    plv: Record<string, number>;
    wpli: Record<string, number>;
    coherence: Record<string, number>;
    rhythmMatch: Record<string, number>;
  }[];
}

/**
 * G-A frame snapshot. Emitted by Gateway when GATEWAY_V2_FRAME_MODE=true,
 * at GATEWAY_FRAME_RATE_HZ (default 30 Hz).
 *
 *  - `devices[]`   — bandpower per device, full snapshot every frame.
 *  - `sync.pairs[].v[]` — bands order matches `sync.bands[]`.
 *  - `statusDelta[]`    — only devices whose state/battery/quality changed
 *                         since the previous tick (the first frame after
 *                         a client connects is a full snapshot).
 */
export interface WSTdFrameV1 {
  type: 'td.frame.v1';
  frameId: number;
  ts: number;
  fpsTarget: number;
  devices: { id: string; theta: number; alpha: number; beta: number; gamma: number }[];
  sync: {
    metric: string;
    bands: string[];
    pairs: { a: string; b: string; v: number[] }[];
  };
  statusDelta: {
    id: string;
    state: string;
    battery: number | null;
    quality: string;
    rssi?: number | null;
    packetLossPercent?: number;
    moduleId?: string;
    source?: 'esp32' | 'cli' | 'osc';
  }[];
}

export interface WSDeviceImpedanceMessage {
  type: 'device.impedance';
  deviceId: string;
  channels: Record<string, number>;
  timestamp: number;
}

/**
 * G-D Dashboard v3 contracts (planned/active depending on DSP/Gateway phase).
 *
 * All messages below are emitted by Gateway based on either OSC input from DSP
 * or internal Gateway events. They are versioned `*.v1` and live alongside the
 * legacy `device.impedance` placeholder while we cut over.
 */

/** Per-device channel quality, 1 Hz cadence. */
export interface WSDeviceQualityV1 {
  type: 'device.quality.v1';
  deviceId: string;
  channels: Record<string, 'good' | 'fair' | 'bad'>;
  notOnHead: boolean;
  ts: number;
}

/** Per-device artifact events, sporadic. */
export interface WSDeviceArtifactsV1 {
  type: 'device.artifacts.v1';
  deviceId: string;
  events: {
    kind: 'blink' | 'jaw_clench' | 'saturation' | 'baseline_drift';
    channels: string[];
    ts: number;
    durationMs: number;
    amplitude: number;
  }[];
}

/** Per-device impedance kΩ snapshot. Replaces the legacy `device.impedance` placeholder. */
export interface WSDeviceImpedanceV1 {
  type: 'device.impedance.v1';
  deviceId: string;
  channels: Record<string, number>;
  ts: number;
}

/** Recording session status. Emitted on transitions and periodically while recording. */
export interface WSSessionStatusV1 {
  type: 'session.status.v1';
  sessionId: string | null;
  recording: boolean;
  startedAt: number | null;
  path: string | null;
  devices: string[];
  ts: number;
}

/** Calibration progress for a single device. */
export interface WSCalibrationStatusV1 {
  type: 'calibration.status.v1';
  deviceId: string;
  state: 'idle' | 'running' | 'done' | 'failed';
  progress: number;
  baseline?: Record<string, number>;
  message?: string;
  ts: number;
}

/** System reboot orchestration progress (D-7). */
export interface WSSystemRebootStatusV1 {
  type: 'system.reboot.status.v1';
  step: number;
  totalSteps: number;
  message: string;
  ok: boolean;
  done: boolean;
  ts: number;
}

/**
 * Optional dedicated full sync matrix channel for Dashboard's Sync Graph.
 * Cadence ~5 Hz, carries all 3 metrics × N bands × M pairs; Gateway falls back
 * to packing one metric+bands into `td.frame.v1.sync` when this channel is off.
 */
export interface WSSyncMatrixV1 {
  type: 'sync.matrix.v1';
  ts: number;
  metrics: string[];
  bands: string[];
  pairs: { a: string; b: string; v: Record<string, number[]> }[];
}

export interface WSSystemStatus {
  type: 'system.status';
  modules: Record<string, boolean>;
  ports: Record<string, number | string>;
  adapters: { name: string; status: 'ok' | 'busy' | 'error' | 'offline' }[];
  timestamp: number;
}

export interface WSCommandAck {
  type: 'command.ack';
  action: string;
  status: string;
  message: string;
  /** Correlation id, present when the originating command carried one. */
  id?: string;
  /** Echoed from scoped commands (global, device, fleet, …). */
  scope?: string;
}

/**
 * G-D scoped command schema sent from Dashboard to Gateway. Routed by Gateway
 * `command-executor` to the right backend (CLI IPC, DSP HTTP, bridge HTTP, or
 * an internal sequencer) based on `scope`.
 */
export type CommandScope = 'global' | 'device' | 'session' | 'calibration' | 'system' | 'fleet';

export interface WSCommand {
  type: 'command';
  scope: CommandScope;
  action: string;
  deviceId?: string;
  params?: Record<string, unknown>;
  /** Optional correlation id, echoed back in the matching `command.ack`. */
  id?: string;
}

/**
 * G-C: Gateway observability snapshot, broadcast at GATEWAY_HEALTH_INTERVAL_MS
 * (default 1 Hz). Mirrors the JSONL line written to var/logs/gateway/run-*.jsonl.
 *
 *  - `mode = 'degraded'` is heuristic only (fps below 80% of target OR a P2 drop
 *    burst). G-C does NOT change Gateway behaviour based on it; G-C.5 will.
 *  - `devices[].lastBandpowerMs / lastSyncMs` are `null` until the first sample.
 *  - `espNodes[]` is empty when the ESP32 fleet is not running.
 */
/** Cold-start cycle log — dashboard → Gateway → `var/logs/cycle/<runId>/ui.jsonl`. */
export type UIEventKind =
  | 'command.dispatched'
  | 'command.ack'
  | 'command.timeout'
  | 'step.enter'
  | 'operator.note';

export interface WSUIEventV1 {
  type: 'ui.event.v1';
  ts: number;
  kind: UIEventKind;
  step?: string;
  data?: Record<string, unknown>;
}

export interface WSGatewayHealthV1 {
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
    /** Bridge HTTP control port (health, reboot). */
    controlPort?: number;
    packets?: number | null;
    firmwareVersion?: string | null;
    bridgeReady?: boolean | null;
    edgeRegistryLabel?: string | null;
    edgeMismatch?: boolean | null;
  }[];
  /** UDP OSC ingress (Gateway); absent on gateways older than 2026-05. */
  osc?: {
    listenPort: number;
    datagrams: number;
    lastDatagramMs: number | null;
    silenceMs: number | null;
  };
  mode: 'normal' | 'degraded';
  /** G-C.5: hysteresis-applied auto-degradation (frame/sync/P2). */
  degradation: {
    active: boolean;
    nominalFpsTarget: number;
    effectiveFrameRateHz: number;
  };
}

export type WSMessage =
  | WSDeviceInfo
  | WSDeviceState
  | WSDeviceEEG
  | WSDeviceStats
  | WSDeviceBattery
  | WSDeviceImpedance
  | WSTdFrameV1
  | WSSystemStatus
  | WSCommandAck
  | WSUIEventV1
  | WSGatewayHealthV1
  | WSDeviceQualityV1
  | WSDeviceArtifactsV1
  | WSDeviceImpedanceV1
  | WSSessionStatusV1
  | WSCalibrationStatusV1
  | WSSystemRebootStatusV1
  | WSSyncMatrixV1;

export interface EEGPoint {
  timestamp: number;
  value: number;
}

export interface DeviceUIState {
  deviceId: string;
  serial: string;
  macShort: string;
  name: string;
  color: string;
  status: string;
  connectionState: 'disconnected' | 'connecting' | 'connected' | 'streaming';
  rssi: number | null;
  /** Last ingress that owns connection state (ESP preferred in Gateway). */
  source?: 'esp32' | 'cli' | 'osc';
  /** ESP32_MODULE_ID when the device is bound to an edge module. */
  moduleId?: string;
  battery: number | null;
  eegBuffers: Record<string, EEGPoint[]>;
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
