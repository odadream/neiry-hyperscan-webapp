// OSC Battery Status Sender
// Sends device battery levels via OSC for visualizer UI
// Uses raw UDP + OSC encoding (no python-osc dependency)

import { createSocket, Socket } from 'dgram';

const OSC_HOST = '127.0.0.1';
const OSC_PORT = 7002;

/**
 * Encode an OSC message manually.
 * Format: address (null-padded) + type tag ",f" (null-padded) + float32 (4 bytes, big-endian)
 */
function encodeOSC(address: string, value: number): Buffer {
  // Pad string to 4-byte boundary with nulls
  const padString = (s: string): Buffer => {
    const buf = Buffer.from(s + '\0');
    const padding = (4 - (buf.length % 4)) % 4;
    return Buffer.concat([buf, Buffer.alloc(padding)]);
  };

  const addrBuf = padString(address);
  const typeBuf = padString(',f');

  // Float32 big-endian
  const floatBuf = Buffer.alloc(4);
  floatBuf.writeFloatBE(value, 0);

  return Buffer.concat([addrBuf, typeBuf, floatBuf]);
}

class OSCBatterySender {
  private socket: Socket | null = null;
  private deviceBatteries = new Map<string, number>();
  private isReady = false;

  constructor() {
    try {
      this.socket = createSocket('udp4');
      this.socket.on('error', (err) => {
        console.warn('[OSC Battery] Socket error:', err.message);
        this.isReady = false;
      });
      this.socket.on('close', () => {
        this.isReady = false;
      });
      this.isReady = true;
      console.log(`[OSC Battery] UDP socket ready for ${OSC_HOST}:${OSC_PORT}`);
    } catch (e) {
      console.warn('[OSC Battery] Failed to create UDP socket:', e);
    }
  }

  sendBattery(deviceId: string, serial: string, batteryLevel: number): void {
    if (!this.socket || !this.isReady) return;

    // Only send if changed (or first time)
    const last = this.deviceBatteries.get(deviceId);
    if (last === batteryLevel) return;
    this.deviceBatteries.set(deviceId, batteryLevel);

    const shortId = this.getShortId(deviceId);

    // Send battery: /neiry/status/<id>/battery <level>
    const battMsg = encodeOSC(`/neiry/status/${shortId}/battery`, batteryLevel);
    this.socket.send(battMsg, OSC_PORT, OSC_HOST);

    // Send serial: /neiry/status/<id>/serial <0> (dummy float, actual serial sent as string would need s-tag)
    // OSC string type is complex, skip serial via OSC - visualizer already knows mapping

    console.log(`[OSC Battery] ${shortId} (${serial}): ${batteryLevel}%`);
  }

  sendConnectionStatus(deviceId: string, serial: string, connected: boolean): void {
    if (!this.socket || !this.isReady) return;

    const shortId = this.getShortId(deviceId);
    const msg = encodeOSC(`/neiry/status/${shortId}/connected`, connected ? 1.0 : 0.0);
    this.socket.send(msg, OSC_PORT, OSC_HOST);

    console.log(`[OSC Battery] ${shortId} connected: ${connected}`);
  }

  sendStats(deviceId: string, serial: string, packetsReceived: number, packetLossPercent: number, effectiveSampleRate: number): void {
    if (!this.socket || !this.isReady) return;

    const shortId = this.getShortId(deviceId);

    const msg1 = encodeOSC(`/neiry/status/${shortId}/packets_received`, packetsReceived);
    const msg2 = encodeOSC(`/neiry/status/${shortId}/packet_loss_percent`, packetLossPercent);
    const msg3 = encodeOSC(`/neiry/status/${shortId}/sample_rate`, effectiveSampleRate);

    this.socket.send(msg1, OSC_PORT, OSC_HOST);
    this.socket.send(msg2, OSC_PORT, OSC_HOST);
    this.socket.send(msg3, OSC_PORT, OSC_HOST);

    console.log(`[OSC Stats] ${shortId} pkts=${packetsReceived} loss=${packetLossPercent.toFixed(2)}% rate=${effectiveSampleRate.toFixed(1)}Hz`);
  }

  destroy(): void {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
      this.isReady = false;
    }
  }

  private getShortId(deviceId: string): string {
    const source = deviceId.toLowerCase();
    const short = source.slice(-6).replace(/[:-]/g, '');
    return short || 'unknown';
  }
}

export const batterySender = new OSCBatterySender();
