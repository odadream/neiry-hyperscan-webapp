// Recent artifact events per device (ring buffer, ~60s).
//
// Powered by `device.artifacts.v1` from Gateway. We trim by both count and
// timestamp window so the UI always shows the last minute regardless of rate.

import { create } from 'zustand';

import type { WSDeviceArtifactsV1, WSMessage } from '@/lib/protocol';

const MAX_EVENTS_PER_DEVICE = 64;
const WINDOW_MS = 60_000;

export type ArtifactKind = WSDeviceArtifactsV1['events'][number]['kind'];

export interface ArtifactEntry {
  kind: ArtifactKind;
  channels: string[];
  ts: number;
  durationMs: number;
  amplitude: number;
}

/** Stable empty list: `?? []` in selectors causes infinite Zustand re-renders. */
const NO_ARTIFACT_EVENTS: ArtifactEntry[] = [];

interface ArtifactStore {
  byDevice: Record<string, ArtifactEntry[]>;
  getEvents: (deviceId: string) => ArtifactEntry[];
  handleMessage: (msg: WSMessage) => void;
}

export const useArtifactStore = create<ArtifactStore>((set, get) => ({
  byDevice: {},
  getEvents: (deviceId) => get().byDevice[deviceId] ?? NO_ARTIFACT_EVENTS,
  handleMessage: (msg) => {
    switch (msg.type) {
      case 'device.artifacts.v1': {
        if (!msg.events.length) break;
        const cutoff = Date.now() - WINDOW_MS;
        set((state) => {
          const prev = state.byDevice[msg.deviceId] ?? [];
          const merged = prev.concat(msg.events).filter((e) => e.ts >= cutoff);
          const trimmed = merged.length > MAX_EVENTS_PER_DEVICE
            ? merged.slice(-MAX_EVENTS_PER_DEVICE)
            : merged;
          return { byDevice: { ...state.byDevice, [msg.deviceId]: trimmed } };
        });
        break;
      }
      default:
        break;
    }
  },
}));
