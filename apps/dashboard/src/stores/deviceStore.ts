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
    rhythmMatch: Record<string, number>;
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
    source: undefined,
    moduleId: undefined,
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
          if (m.type === 'td.frame.v1') {
            // G-A: one snapshot replaces N×dsp.bandpower + 1×sync.matrix.
            for (const d of m.devices) {
              const dev = ensureDevice(d.id);
              next.set(d.id, {
                ...dev,
                bandpower: {
                  theta: d.theta,
                  alpha: d.alpha,
                  beta: d.beta,
                  gamma: d.gamma,
                },
              });
              deviceChanged = true;
            }
            for (const s of m.statusDelta) {
              const dev = ensureDevice(s.id);
              const patch: Partial<DeviceUIState> = {};
              if (s.state === 'disconnected' || s.state === 'connecting' ||
                  s.state === 'connected' || s.state === 'streaming') {
                patch.connectionState = s.state;
              }
              if (s.battery !== null && s.battery !== undefined) {
                patch.battery = s.battery;
              }
              if (s.moduleId !== undefined) {
                patch.moduleId = s.moduleId;
              }
              if (s.source === 'esp32' || s.source === 'cli' || s.source === 'osc') {
                patch.source = s.source;
              }
              if (s.rssi !== undefined) {
                patch.rssi = s.rssi;
              }
              if (s.packetLossPercent !== undefined) {
                patch.stats = { ...dev.stats, packetLossPercent: s.packetLossPercent };
              }
              if (Object.keys(patch).length > 0) {
                next.set(s.id, { ...dev, ...patch });
                deviceChanged = true;
              }
            }
            // Reproject sync pairs to the legacy plv/wpli/coherence shape
            // used by sync UI panels. Frame currently carries one metric
            // (default 'plv'); other metrics fall back to {} so existing
            // selectors stay defensive.
            const bandKeys = m.sync.bands;
            syncPairsUpdate = m.sync.pairs.map((p) => {
              const obj: Record<string, number> = {};
              for (let i = 0; i < bandKeys.length; i++) {
                obj[bandKeys[i]] = p.v[i] ?? 0;
              }
              return {
                devices: [p.a, p.b] as [string, string],
                plv: m.sync.metric === 'plv' ? obj : {},
                wpli: m.sync.metric === 'wpli' ? obj : {},
                coherence: m.sync.metric === 'coherence' ? obj : {},
                rhythmMatch: m.sync.metric === 'rhythm_match' ? obj : {},
              };
            });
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
              const stPatch: Partial<DeviceUIState> = {
                connectionState: m.state,
                rssi: m.rssi,
              };
              if (m.moduleId !== undefined) {
                stPatch.moduleId = m.moduleId;
              }
              if (m.source === 'esp32' || m.source === 'cli' || m.source === 'osc') {
                stPatch.source = m.source;
              }
              updateDevice(m.deviceId, stPatch);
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

            case 'device.impedance.v1': {
              updateDevice(m.deviceId, { impedance: m.channels });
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
