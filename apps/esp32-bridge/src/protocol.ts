export type BridgeCommandType =
  | 'scan.start'
  | 'scan.stop'
  | 'device.connect'
  | 'device.disconnect'
  | 'stream.start'
  | 'stream.stop'
  | 'ping'
  | 'diag.snapshot'
  | 'bond.clear'
  | 'config.binary';

export interface BridgeCommand {
  id: string;
  type: BridgeCommandType;
  deviceMac?: string;
  payload?: Record<string, unknown>;
}

export type BridgeEventType =
  | 'bridge.ready'
  | 'scan.result'
  | 'device.connected'
  | 'device.disconnected'
  | 'stream.packet'
  | 'error'
  | 'pong'
  | 'diag.tick'
  | 'diag.alert'
  | 'diag.recovery'
  | 'diag.state'
  | 'diag.command';

export interface BridgeEvent {
  type: BridgeEventType;
  ts: string;
  deviceMac?: string;
  payload?: Record<string, unknown>;
}

export interface HeadbandDescriptor {
  mac: string;
  name: string;
  rssi: number;
}

export interface EegFrame {
  sequence: number;
  sampleRate: number;
  channels: number[];
  battery?: number;
}

export interface EegPacket {
  sequence: number;
  sampleRate: number;
  frames: number[][];
  battery?: number;
}
