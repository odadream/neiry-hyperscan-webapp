import { create } from 'zustand';
import type { DeviceUIState, WSMessage } from '@/lib/protocol';

interface DeviceStore {
  devices: Map<string, DeviceUIState>;
  syncPairs: {
    devices: [string, string];
    plv: Record<string, number>;
    wpli: Record<string, number>;
    coherence: Record<string, number>;
  }[];
  getDevice: (id: string) => DeviceUIState | undefined;
  getDeviceIds: () => string[];
  getDeviceCount: () => number;
  handleMessage: (msg: WSMessage) => void;
}

const MAX_EEG_POINTS = 500; // 10 sec @ 50 Hz

function createDeviceState(deviceId: string): DeviceUIState {
  return {
    deviceId,
    serial: 'unknown',
    macShort: '----',
    name: 'Unknown',
    color: 'gray',
    status: 'unpaired',
    connectionState: 'disconnected',
    rssi: null,
    battery: null,
    eegBuffers: {},
    stats: { packetsReceived: 0, packetsLost: 0, packetLossPercent: 0, effectiveSampleRate: 0 },
    impedance: null,
    bandpower: null,
    channelMode: 'monopolar',
  };
}

export const useDeviceStore = create<DeviceStore>((set, get) => ({
  devices: new Map(),
  syncPairs: [],

  getDevice: (id) => get().devices.get(id),
  getDeviceIds: () => Array.from(get().devices.keys()),
  getDeviceCount: () => get().devices.size,

  handleMessage: (msg) => {
    set((state) => {
      const next = new Map(state.devices);

      switch (msg.type) {
        case 'device.info': {
          let dev = next.get(msg.deviceId);
          if (!dev) {
            dev = createDeviceState(msg.deviceId);
            next.set(msg.deviceId, dev);
          }
          dev.serial = msg.serial;
          dev.macShort = msg.macShort;
          dev.name = msg.name;
          dev.color = msg.color;
          dev.status = msg.status;
          break;
        }

        case 'device.state': {
          let dev = next.get(msg.deviceId);
          if (!dev) {
            dev = createDeviceState(msg.deviceId);
            next.set(msg.deviceId, dev);
          }
          dev.connectionState = msg.state;
          dev.rssi = msg.rssi;
          break;
        }

        case 'device.eeg': {
          let dev = next.get(msg.deviceId);
          if (!dev) {
            dev = createDeviceState(msg.deviceId);
            next.set(msg.deviceId, dev);
          }
          for (const [ch, values] of Object.entries(msg.samples)) {
            if (!dev.eegBuffers[ch]) dev.eegBuffers[ch] = [];
            const buf = dev.eegBuffers[ch];
            for (let i = 0; i < values.length; i++) {
              buf.push({ timestamp: msg.ts + i * 20, value: values[i] });
            }
            if (buf.length > MAX_EEG_POINTS) {
              dev.eegBuffers[ch] = buf.slice(-MAX_EEG_POINTS);
            }
          }
          break;
        }

        case 'device.stats': {
          let dev = next.get(msg.deviceId);
          if (!dev) {
            dev = createDeviceState(msg.deviceId);
            next.set(msg.deviceId, dev);
          }
          dev.stats = {
            packetsReceived: msg.packetsReceived,
            packetsLost: msg.packetsLost,
            packetLossPercent: msg.packetLossPercent,
            effectiveSampleRate: msg.effectiveSampleRate,
          };
          break;
        }

        case 'device.battery': {
          let dev = next.get(msg.deviceId);
          if (!dev) {
            dev = createDeviceState(msg.deviceId);
            next.set(msg.deviceId, dev);
          }
          dev.battery = msg.level;
          break;
        }

        case 'device.impedance': {
          let dev = next.get(msg.deviceId);
          if (!dev) {
            dev = createDeviceState(msg.deviceId);
            next.set(msg.deviceId, dev);
          }
          dev.impedance = msg.channels;
          break;
        }

        case 'dsp.bandpower': {
          const id = msg.deviceId;
          if (id === 'all') {
            // Average bandpower — could store separately if needed
            break;
          }
          let dev = next.get(id);
          if (!dev) {
            dev = createDeviceState(id);
            next.set(id, dev);
          }
          dev.bandpower = {
            theta: msg.theta ?? dev.bandpower?.theta ?? 0,
            alpha: msg.alpha ?? dev.bandpower?.alpha ?? 0,
            beta: msg.beta ?? dev.bandpower?.beta ?? 0,
            gamma: msg.gamma ?? dev.bandpower?.gamma ?? 0,
          };
          break;
        }

        default:
          break;
      }

      return { devices: next };
    });

    // Handle sync matrix separately (doesn't modify devices map)
    if (msg.type === 'sync.matrix') {
      set({ syncPairs: msg.pairs });
    }
  },
}));
