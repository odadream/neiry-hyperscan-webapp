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
const BATCH_MS = 100; // batch WS messages to reduce React re-renders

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

// Batch buffers (module-level to survive store re-creation during HMR)
let pendingMessages: WSMessage[] = [];
let batchTimeout: ReturnType<typeof setTimeout> | null = null;

export const useDeviceStore = create<DeviceStore>((set, get) => ({
  devices: new Map(),
  deviceIds: [],
  deviceCount: 0,
  syncPairs: [],

  getDevice: (id) => get().devices.get(id),

  handleMessage: (msg) => {
    pendingMessages.push(msg);
    if (batchTimeout) return;

    batchTimeout = setTimeout(() => {
      const batch = pendingMessages;
      pendingMessages = [];
      batchTimeout = null;

      set((state) => {
        const next = new Map(state.devices);
        let deviceChanged = false;
        let keysChanged = false;
        let syncPairsUpdate: typeof state.syncPairs | undefined;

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

        for (const m of batch) {
          if (m.type === 'sync.matrix') {
            syncPairsUpdate = m.pairs;
            continue;
          }

          switch (m.type) {
            case 'device.info': {
              const dev = ensureDevice(m.deviceId);
              next.set(m.deviceId, {
                ...dev,
                serial: m.serial,
                macShort: m.macShort,
                name: m.name,
                color: m.color,
                status: m.status,
              });
              deviceChanged = true;
              break;
            }

            case 'device.state': {
              updateDevice(m.deviceId, { connectionState: m.state, rssi: m.rssi });
              break;
            }

            case 'device.eeg': {
              const dev = ensureDevice(m.deviceId);
              const updatedChannels: Record<string, EEGPoint[]> = {};
              for (const [ch, values] of Object.entries(m.samples)) {
                let buf = dev.eegBuffers[ch];
                if (!buf) {
                  buf = [];
                } else {
                  buf = buf.slice(); // shallow copy only the channel being updated
                }
                for (let i = 0; i < values.length; i++) {
                  buf.push({ timestamp: m.ts + i * 20, value: values[i] });
                }
                if (buf.length > MAX_EEG_POINTS) {
                  buf = buf.slice(-MAX_EEG_POINTS);
                }
                updatedChannels[ch] = buf;
              }
              next.set(m.deviceId, {
                ...dev,
                eegBuffers: { ...dev.eegBuffers, ...updatedChannels },
              });
              deviceChanged = true;
              break;
            }

            case 'device.stats': {
              updateDevice(m.deviceId, {
                stats: {
                  packetsReceived: m.packetsReceived,
                  packetsLost: m.packetsLost,
                  packetLossPercent: m.packetLossPercent,
                  effectiveSampleRate: m.effectiveSampleRate,
                },
              });
              break;
            }

            case 'device.battery': {
              updateDevice(m.deviceId, { battery: m.level });
              break;
            }

            case 'device.impedance': {
              updateDevice(m.deviceId, { impedance: m.channels });
              break;
            }

            case 'dsp.bandpower': {
              const id = m.deviceId;
              if (id === 'all') break;
              const dev = ensureDevice(id);
              const prev = dev.bandpower ?? { theta: 0, alpha: 0, beta: 0, gamma: 0 };
              next.set(id, {
                ...dev,
                bandpower: {
                  theta: m.theta ?? prev.theta,
                  alpha: m.alpha ?? prev.alpha,
                  beta: m.beta ?? prev.beta,
                  gamma: m.gamma ?? prev.gamma,
                },
              });
              deviceChanged = true;
              break;
            }

            default:
              break;
          }
        }

        const result: Partial<DeviceStore> = {};
        if (deviceChanged || keysChanged) {
          result.devices = next;
          if (keysChanged) {
            result.deviceIds = Array.from(next.keys());
            result.deviceCount = next.size;
          }
        }
        if (syncPairsUpdate) {
          result.syncPairs = syncPairsUpdate;
        }

        return Object.keys(result).length ? result : state;
      });
    }, BATCH_MS);
  },
}));
