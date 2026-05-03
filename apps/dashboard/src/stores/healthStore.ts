// G-C: latest gateway.health.v1 snapshot, updated 1 Hz from the WS hook.
//
// Kept intentionally tiny — this store only mirrors the last received payload.
// UI components (Sidebar block) read it via `useHealthStore`.

import { create } from 'zustand';

import type { WSGatewayHealthV1, WSMessage } from '@/lib/protocol';

interface HealthStore {
  /** Last `gateway.health.v1` payload, or `null` until the first message. */
  health: WSGatewayHealthV1 | null;
  /** ms timestamp of the last received message (Date.now()). */
  receivedAt: number;
  handleMessage: (msg: WSMessage) => void;
}

export const useHealthStore = create<HealthStore>((set) => ({
  health: null,
  receivedAt: 0,
  handleMessage: (msg) => {
    if (msg.type === 'gateway.health.v1') {
      set({ health: msg, receivedAt: Date.now() });
    }
  },
}));
