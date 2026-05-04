// Per-device calibration state, mirrored from `calibration.status.v1`.

import { create } from 'zustand';

import type { WSMessage } from '@/lib/protocol';

export type CalibrationState = 'idle' | 'running' | 'done' | 'failed';

export interface CalibrationSnapshot {
  state: CalibrationState;
  progress: number;
  baseline?: Record<string, number>;
  message?: string;
  ts: number;
}

interface CalibrationStore {
  byDevice: Record<string, CalibrationSnapshot>;
  getCalibration: (deviceId: string) => CalibrationSnapshot | undefined;
  handleMessage: (msg: WSMessage) => void;
}

export const useCalibrationStore = create<CalibrationStore>((set, get) => ({
  byDevice: {},
  getCalibration: (deviceId) => get().byDevice[deviceId],
  handleMessage: (msg) => {
    switch (msg.type) {
      case 'calibration.status.v1':
        set((state) => ({
          byDevice: {
            ...state.byDevice,
            [msg.deviceId]: {
              state: msg.state,
              progress: msg.progress,
              baseline: msg.baseline,
              message: msg.message,
              ts: msg.ts,
            },
          },
        }));
        break;
      default:
        break;
    }
  },
}));
