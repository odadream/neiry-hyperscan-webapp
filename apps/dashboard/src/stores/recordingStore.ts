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
  handleMessage: (msg: WSMessage) => void;
}

export const useRecordingStore = create<RecordingStore>((set) => ({
  sessionId: null,
  recording: false,
  startedAt: null,
  path: null,
  devices: [],
  ts: 0,
  handleMessage: (msg) => {
    if (msg.type !== 'session.status.v1') return;
    set({
      sessionId: msg.sessionId,
      recording: msg.recording,
      startedAt: msg.startedAt,
      path: msg.path,
      devices: msg.devices,
      ts: msg.ts,
    });
  },
}));
