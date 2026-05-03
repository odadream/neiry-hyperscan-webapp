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
  }[];
}

export interface WSDeviceImpedanceMessage {
  type: 'device.impedance';
  deviceId: string;
  channels: Record<string, number>;
  timestamp: number;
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
  | WSCommandAck;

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
