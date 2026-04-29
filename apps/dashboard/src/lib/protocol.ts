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
  | WSDSPBandpower
  | WSSyncMatrix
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
