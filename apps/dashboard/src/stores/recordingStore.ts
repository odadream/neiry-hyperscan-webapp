// Active recording session state, mirrored from `session.status.v1`.

import { create } from 'zustand';

import type { WSMessage } from '@/lib/protocol';

interface RecordingStore {
  sessionId: string | null;
  recording: boolean;
  startedAt: number | null;
  path: string | null;
  devices: string[];
  ts: number;
  /** MAC addresses selected for the next session.start (subset filter). */
  selectedDeviceIds: string[];
  autoOnStream: boolean;
  toggleDevice: (mac: string) => void;
  setAutoOnStream: (v: boolean) => void;
  handleMessage: (msg: WSMessage) => void;
}

export const useRecordingStore = create<RecordingStore>((set) => ({
  sessionId: null,
  recording: false,
  startedAt: null,
  path: null,
  devices: [],
  ts: 0,
  selectedDeviceIds: [],
  autoOnStream: false,
  toggleDevice: (mac) => {
    const m = mac.toLowerCase();
    set((s) => ({
      selectedDeviceIds: s.selectedDeviceIds.includes(m)
        ? s.selectedDeviceIds.filter((x) => x !== m)
        : [...s.selectedDeviceIds, m],
    }));
  },
  setAutoOnStream: (autoOnStream) => set({ autoOnStream }),
  handleMessage: (msg) => {
    switch (msg.type) {
      case 'session.status.v1':
        set((s) => ({
          sessionId: msg.sessionId,
          recording: msg.recording,
          startedAt:
            msg.recording && msg.startedAt == null
              ? (s.startedAt ?? Date.now())
              : msg.startedAt,
          path: msg.path,
          devices: msg.devices,
          ts: msg.ts,
        }));
        break;
      default:
        break;
    }
  },
}));
