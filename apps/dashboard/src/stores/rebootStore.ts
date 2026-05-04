import { create } from 'zustand';

import type { WSMessage } from '@/lib/protocol';

interface RebootStore {
  modalOpen: boolean;
  lastStep: number;
  totalSteps: number;
  lastMessage: string;
  done: boolean;
  ok: boolean;
  log: string[];
  setModalOpen: (open: boolean) => void;
  clearLog: () => void;
  handleMessage: (msg: WSMessage) => void;
}

export const useRebootStore = create<RebootStore>((set) => ({
  modalOpen: false,
  lastStep: 0,
  totalSteps: 6,
  lastMessage: '',
  done: false,
  ok: true,
  log: [],
  setModalOpen: (modalOpen) => set({ modalOpen }),
  clearLog: () => set({ log: [], done: false, lastStep: 0, lastMessage: '' }),
  handleMessage: (msg) => {
    switch (msg.type) {
      case 'system.reboot.status.v1':
        set((s) => ({
          lastStep: msg.step,
          totalSteps: msg.totalSteps,
          lastMessage: msg.message,
          done: msg.done,
          ok: msg.ok,
          log: [...s.log, `[${msg.step}/${msg.totalSteps}] ${msg.message}`],
        }));
        break;
      default:
        break;
    }
  },
}));
