import { create } from 'zustand';
import type { DeviceUIState, EEGPoint, WSMessage } from '@/lib/protocol';

interface DeviceStore {
  devices: Map<string, DeviceUIState>;
  deviceIds: string[];
  deviceCount: number;
  syncPairs: {
    devices: [string, string];
    plv: Record<string, number>;
    wpli: Record<string, number>;
    coherence: Record<string, number>;
  }[];
  getDevice: (id: string) => DeviceUIState | undefined;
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
  deviceIds: [],
  deviceCount: 0,
  syncPairs: [],

  getDevice: (id) => get().devices.get(id),

  handleMessage: (msg) => {
    if (msg.type === 'sync.matrix') {
      set({ syncPairs: msg.pairs });
      return;
    }

    set((state) => {
      const next = new Map(state.devices);
      let deviceChanged = false;
      let keysChanged = false;

      const ensureDevice = (id: string): DeviceUIState => {
        let dev = next.get(id);
        if (!dev) {
          dev = createDeviceState(id);
          next.set(id, dev);
          keysChanged = true;
          deviceChanged = true;
        }
        return dev;
      };

      const updateDevice = (id: string, patch: Partial<DeviceUIState>): void => {
        const dev = ensureDevice(id);
        const updated = { ...dev, ...patch };
        next.set(id, updated);
        deviceChanged = true;
      };

      switch (msg.type) {
        case 'device.info': {
          const dev = ensureDevice(msg.deviceId);
          next.set(msg.deviceId, {
            ...dev,
            serial: msg.serial,
            macShort: msg.macShort,
            name: msg.name,
            color: msg.color,
            status: msg.status,
          });
          deviceChanged = true;
          break;
        }

        case 'device.state': {
          updateDevice(msg.deviceId, { connectionState: msg.state, rssi: msg.rssi });
          break;
        }

        case 'device.eeg': {
          const dev = ensureDevice(msg.deviceId);
          const newBuffers: Record<string, EEGPoint[]> = {};
          for (const [ch, existing] of Object.entries(dev.eegBuffers)) {
            newBuffers[ch] = existing.slice();
          }
          for (const [ch, values] of Object.entries(msg.samples)) {
            if (!newBuffers[ch]) newBuffers[ch] = [];
            for (let i = 0; i < values.length; i++) {
              newBuffers[ch].push({ timestamp: msg.ts + i * 20, value: values[i] });
            }
            if (newBuffers[ch].length > MAX_EEG_POINTS) {
              newBuffers[ch] = newBuffers[ch].slice(-MAX_EEG_POINTS);
            }
          }
          next.set(msg.deviceId, { ...dev, eegBuffers: newBuffers });
          deviceChanged = true;
          break;
        }

        case 'device.stats': {
          updateDevice(msg.deviceId, {
            stats: {
              packetsReceived: msg.packetsReceived,
              packetsLost: msg.packetsLost,
              packetLossPercent: msg.packetLossPercent,
              effectiveSampleRate: msg.effectiveSampleRate,
            },
          });
          break;
        }

        case 'device.battery': {
          updateDevice(msg.deviceId, { battery: msg.level });
          break;
        }

        case 'device.impedance': {
          updateDevice(msg.deviceId, { impedance: msg.channels });
          break;
        }

        case 'dsp.bandpower': {
          const id = msg.deviceId;
          if (id === 'all') break;
          const dev = ensureDevice(id);
          const prev = dev.bandpower ?? { theta: 0, alpha: 0, beta: 0, gamma: 0 };
          next.set(id, {
            ...dev,
            bandpower: {
              theta: msg.theta ?? prev.theta,
              alpha: msg.alpha ?? prev.alpha,
              beta: msg.beta ?? prev.beta,
              gamma: msg.gamma ?? prev.gamma,
            },
          });
          deviceChanged = true;
          break;
        }

        default:
          break;
      }

      if (!deviceChanged && !keysChanged) {
        return state; // no change, prevent re-render
      }

      if (!keysChanged) {
        return { devices: next };
      }

      return {
        devices: next,
        deviceIds: Array.from(next.keys()),
        deviceCount: next.size,
      };
    });
  },
}));
