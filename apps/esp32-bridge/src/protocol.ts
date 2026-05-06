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
  | 'diag.command'
  /** Firmware LED v2.0 base state (`sys_state_name`); emitted on transitions only (ESP32 firmware). */
  | 'diag.led.sys';

export interface BridgeEvent {
  type: BridgeEventType;
  ts: string;
  deviceMac?: string;
  payload?: Record<string, unknown>;
}

/**
 * Optional payload fields on `bridge.ready` (firmware reports its identity
 * for runtime cross-check against the lab edge registry; both fields may be
 * absent on older firmware).
 *
 * See docs/ops/esp32-edge-registry.md and apps/esp32-firmware/main/app_main.c
 * (`emit_ready_event`).
 */
export interface BridgeReadyPayload {
  efuseMac?: string;
  bleMac?: string;
  /** From firmware `esp_app_desc_t::version` (requires recent ESP32-C5 build). */
  fwVersion?: string;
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
