// Latest per-device channel quality (good/fair/bad) plus not-on-head flag.
//
// Updated 1 Hz via `device.quality.v1`. Components subscribe via `getQuality(id)`
// or by reading the whole map.

import { create } from 'zustand';

import type { WSMessage } from '@/lib/protocol';

export type QualityLevel = 'good' | 'fair' | 'bad';

export interface DeviceQualitySnapshot {
  channels: Record<string, QualityLevel>;
  notOnHead: boolean;
  ts: number;
}

interface QualityStore {
  byDevice: Record<string, DeviceQualitySnapshot>;
  getQuality: (deviceId: string) => DeviceQualitySnapshot | undefined;
  handleMessage: (msg: WSMessage) => void;
}

export const useQualityStore = create<QualityStore>((set, get) => ({
  byDevice: {},
  getQuality: (deviceId) => get().byDevice[deviceId],
  handleMessage: (msg) => {
    switch (msg.type) {
      case 'device.quality.v1':
        set((state) => ({
          byDevice: {
            ...state.byDevice,
            [msg.deviceId]: { channels: msg.channels, notOnHead: msg.notOnHead, ts: msg.ts },
          },
        }));
        break;
      default:
        break;
    }
  },
}));
