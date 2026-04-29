import { create } from 'zustand';
import type { WSMessage } from '@/lib/protocol';

interface SystemStore {
  modules: Record<string, boolean>;
  ports: Record<string, number | string>;
  adapters: { name: string; status: 'ok' | 'idle' | 'busy' | 'error' | 'offline' }[];
  lastUpdate: number;
  handleMessage: (msg: WSMessage) => void;
}

export const useSystemStore = create<SystemStore>((set) => ({
  modules: {},
  ports: { osc: 7002, websocket: 8081, lsl: 'auto' },
  adapters: [],
  lastUpdate: 0,

  handleMessage: (msg) => {
    if (msg.type === 'system.status') {
      set({
        modules: msg.modules,
        ports: msg.ports,
        adapters: msg.adapters,
        lastUpdate: msg.timestamp,
      });
    }
  },
}));
