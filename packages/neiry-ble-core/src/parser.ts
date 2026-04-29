// EEG Packet Parser
// Implements the Neiry/BrainBit BLE protocol data format

import type { EEGPacket, EEGPoint, DeviceSettings, ConnectionStats, ImpedancePoint, ProtocolValidationResult } from './types.js';
import { EEG_PARAMS, VOLTAGE_REF } from './protocol.js';

/**
 * Parse EEG data from BLE notify packet.
 * Each packet contains multiple frames (typically 8 frames of 4 channels each).
 * Returns array of EEGPoint with interpolated timestamps.
 */
export function parseEEGData(
  data: DataView,
  settings: DeviceSettings,
  stats: ConnectionStats
): EEGPoint[] | null {
  const now = performance.now() / 1000;
  const counterSize = settings.counterSize;
  const totalLen = data.byteLength;

  if (totalLen < counterSize + 1) return null;

  let offset = 0;

  // Read counter
  let rawCounter: number;
  if (counterSize === 4) {
    rawCounter = data.getUint32(0, true); // little-endian for pro (device 822058)
    offset = 4;
  } else {
    rawCounter = data.getUint16(0, true); // little-endian for legacy
    offset = 2;
  }

  const counter = rawCounter >> EEG_PARAMS.COUNTER_SHIFT;

  // Update stats
  stats.packetsReceived++;
  stats.bytesReceived += totalLen;
  if (!stats.startTime) stats.startTime = now;

  // Packet loss detection via BLE counter (more accurate than time-based)
  if (stats.lastCounter !== null) {
    const counterDiff = counter - stats.lastCounter;
    if (counterDiff > 1) {
      stats.packetsLost += counterDiff - 1;
    }
  }
  stats.lastCounter = counter;
  stats.lastPacketTime = now;
  stats.packetLossPercent = stats.packetsReceived > 0
    ? (stats.packetsLost / (stats.packetsReceived + stats.packetsLost)) * 100
    : 0;

  // Calculate effective sample rate (samples per channel per second)
  // We will update totalFrames after parsing frames below

  // Parse EEG frames: [0x00 marker] + [3 bytes * 4 channels]
  const channels = settings.channels;
  const frameSize = 1 + EEG_PARAMS.NUM_CHANNELS * EEG_PARAMS.BYTES_PER_SAMPLE;
  const frames: EEGPoint[][] = [];

  while (offset + frameSize <= totalLen) {
    const marker = data.getUint8(offset);
    offset++;

    if (marker !== EEG_PARAMS.FRAME_MARKER) {
      continue;
    }

    const framePoints: EEGPoint[] = [];
    for (let i = 0; i < channels.length && i < EEG_PARAMS.NUM_CHANNELS; i++) {
      if (offset + EEG_PARAMS.BYTES_PER_SAMPLE > totalLen) break;

      const raw = readSigned24(data, offset, settings.littleEndian);
      offset += EEG_PARAMS.BYTES_PER_SAMPLE;

      const uv = scaleToUV(raw, settings);
      framePoints.push({
        timestamp: now, // Will be interpolated below
        channel: channels[i],
        value: uv,
      });
    }
    if (framePoints.length > 0) {
      frames.push(framePoints);
    }
  }

  if (frames.length === 0) return null;

  stats.totalFrames += frames.length;

  // Calculate effective sample rate (samples per channel per second)
  if (stats.startTime) {
    const duration = now - stats.startTime;
    if (duration > 0) {
      stats.effectiveSampleRate = stats.totalFrames / duration;
    }
  }

  // Interpolate timestamps within packet
  // Each frame is 1/250s apart (4ms per sample at 250Hz)
  const sampleInterval = 1.0 / EEG_PARAMS.SAMPLE_RATE;
  const packetDuration = (frames.length - 1) * sampleInterval;
  const packetStartTime = now - packetDuration;

  const allPoints: EEGPoint[] = [];
  for (let f = 0; f < frames.length; f++) {
    const frameTime = packetStartTime + f * sampleInterval;
    for (const pt of frames[f]) {
      allPoints.push({ ...pt, timestamp: frameTime });
    }
  }

  return allPoints;
}

/**
 * Legacy: parse single EEG packet (returns first frame only as EEGPacket)
 */
export function parseEEGPacket(
  data: DataView,
  settings: DeviceSettings,
  stats: ConnectionStats
): EEGPacket | null {
  const points = parseEEGData(data, settings, stats);
  if (!points || points.length === 0) return null;

  const now = performance.now() / 1000;
  const counterSize = settings.counterSize;
  let rawCounter = 0;
  if (counterSize === 4) {
    rawCounter = data.getUint32(0, true);
  } else {
    rawCounter = data.getUint16(0, true);
  }
  const counter = rawCounter >> EEG_PARAMS.COUNTER_SHIFT;

  const samples: Record<string, number> = {};
  const rawSamples: Record<string, number> = {};

  // Take first frame only (first 4 points)
  const firstFrame = points.slice(0, settings.channels.length);
  for (const pt of firstFrame) {
    samples[pt.channel] = pt.value;
  }

  return {
    timestamp: now,
    packetNum: counter,
    marker: 0,
    samples,
    rawSamples,
  };
}

export function parseImpedanceData(
  data: DataView,
  settings: DeviceSettings
): ImpedancePoint[] | null {
  const totalLen = data.byteLength;
  const offset = 0;
  const channels = settings.channels;

  if (totalLen < channels.length * 4) return null;

  const now = performance.now() / 1000;
  const points: ImpedancePoint[] = [];

  for (let i = 0; i < channels.length; i++) {
    const raw = data.getFloat32(offset + i * 4, true);
    points.push({
      timestamp: now,
      channel: channels[i],
      valueKohm: raw,
    });
  }

  return points;
}

export function parseBatteryData(data: DataView): number {
  if (data.byteLength < 1) return -1;
  return data.getUint8(0);
}

function readSigned24(data: DataView, offset: number, littleEndian: boolean): number {
  let raw: number;
  if (littleEndian) {
    raw = data.getUint8(offset) | (data.getUint8(offset + 1) << 8) | (data.getUint8(offset + 2) << 16);
  } else {
    raw = (data.getUint8(offset) << 16) | (data.getUint8(offset + 1) << 8) | data.getUint8(offset + 2);
  }
  // Sign extend from 24 to 32 bits
  if (raw & 0x800000) {
    raw |= ~0xFFFFFF;
  }
  return raw;
}

function scaleToUV(raw: number, settings: DeviceSettings): number {
  const { voltageRange, gain } = settings;
  return (raw / VOLTAGE_REF) * (voltageRange / gain) * 1e6;
}

export function createEmptyStats(): ConnectionStats {
  return {
    packetsReceived: 0,
    packetsLost: 0,
    packetLossPercent: 0,
    bytesReceived: 0,
    startTime: null,
    lastPacketTime: null,
    effectiveSampleRate: 0,
    lastCounter: null,
    totalFrames: 0,
  };
}

export function createEmptyValidation(): ProtocolValidationResult {
  return {
    serviceFound: false,
    serviceUUID: '',
    characteristicsFound: {},
    characteristicUUIDs: {},
    notifyWorking: false,
    writeWorking: false,
    batteryReadable: false,
  };
}
