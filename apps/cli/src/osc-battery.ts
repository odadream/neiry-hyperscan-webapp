// OSC Battery Status Sender
// Sends device battery levels via OSC for visualizer UI

import { SimpleUDPClient } from 'pythonosc';

const OSC_HOST = '127.0.0.1';
const OSC_PORT = 7002;

class OSCBatterySender {
  private client: any = null;
  private deviceBatteries = new Map<string, number>();

  constructor() {
    // Lazy init — only create client when needed
  }

  private getClient(): any {
    if (!this.client) {
      try {
        // Dynamic import to avoid hard dependency
        const { udp_client } = require('pythonosc');
        this.client = new udp_client.SimpleUDPClient(OSC_HOST, OSC_PORT);
        console.log(`[OSC Battery] Client created for ${OSC_HOST}:${OSC_PORT}`);
      } catch (e) {
        console.warn('[OSC Battery] python-osc not available, battery status disabled');
        return null;
      }
    }
    return this.client;
  }

  sendBattery(deviceId: string, serial: string, batteryLevel: number): void {
    const client = this.getClient();
    if (!client) return;

    // Only send if changed (or first time)
    const last = this.deviceBatteries.get(deviceId);
    if (last === batteryLevel) return;
    this.deviceBatteries.set(deviceId, batteryLevel);

    // Send as OSC: /neiry/status/<device_id>/battery <level>
    const shortId = this.getShortId(deviceId);
    const addr = `/neiry/status/${shortId}/battery`;
    client.send_message(addr, batteryLevel);

    // Also send serial mapping: /neiry/status/<device_id>/serial <serial>
    if (serial) {
      const serialAddr = `/neiry/status/${shortId}/serial`;
      client.send_message(serialAddr, serial);
    }

    console.log(`[OSC Battery] ${shortId} (${serial}): ${batteryLevel}%`);
  }

  sendConnectionStatus(deviceId: string, serial: string, connected: boolean): void {
    const client = this.getClient();
    if (!client) return;

    const shortId = this.getShortId(deviceId);
    const addr = `/neiry/status/${shortId}/connected`;
    client.send_message(addr, connected ? 1.0 : 0.0);

    console.log(`[OSC Battery] ${shortId} connected: ${connected}`);
  }

  private getShortId(deviceId: string): string {
    // Use same logic as bandpower: last 6 chars sanitized
    const source = deviceId.toLowerCase();
    const short = source.slice(-6).replace(/[:-]/g, '');
    return short || 'unknown';
  }
}

export const batterySender = new OSCBatterySender();
