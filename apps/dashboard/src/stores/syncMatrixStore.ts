// Full neurosync matrix (3 metrics x N bands x M pairs) mirrored from
// `sync.matrix.v1`. Until the dedicated channel is wired in D-4 we also accept
// `td.frame.v1.sync` as a compatibility source (single metric + bands).

import { create } from 'zustand';

import type { WSMessage } from '@/lib/protocol';

export interface SyncPair {
  a: string;
  b: string;
  /** metric -> band -> value. */
  v: Record<string, Record<string, number>>;
}

interface SyncMatrixStore {
  metrics: string[];
  bands: string[];
  pairs: SyncPair[];
  ts: number;
  handleMessage: (msg: WSMessage) => void;
}

function fromTdFrame(msg: Extract<WSMessage, { type: 'td.frame.v1' }>): SyncMatrixStore {
  const metric = msg.sync.metric || 'plv';
  const bands = msg.sync.bands;
  const pairs: SyncPair[] = msg.sync.pairs.map((p) => {
    const perBand: Record<string, number> = {};
    for (let i = 0; i < bands.length; i++) {
      perBand[bands[i]] = p.v[i] ?? 0;
    }
    return { a: p.a, b: p.b, v: { [metric]: perBand } };
  });
  return { metrics: [metric], bands, pairs, ts: msg.ts, handleMessage: () => {} };
}

export const useSyncMatrixStore = create<SyncMatrixStore>((set) => ({
  metrics: [],
  bands: [],
  pairs: [],
  ts: 0,
  handleMessage: (msg) => {
    switch (msg.type) {
      case 'sync.matrix.v1': {
        const pairs: SyncPair[] = msg.pairs.map((p) => {
          const v: Record<string, Record<string, number>> = {};
          for (const metric of msg.metrics) {
            const arr = p.v[metric];
            if (!arr) continue;
            const perBand: Record<string, number> = {};
            for (let i = 0; i < msg.bands.length; i++) {
              perBand[msg.bands[i]] = arr[i] ?? 0;
            }
            v[metric] = perBand;
          }
          return { a: p.a, b: p.b, v };
        });
        set({ metrics: msg.metrics, bands: msg.bands, pairs, ts: msg.ts });
        break;
      }
      case 'td.frame.v1': {
        const next = fromTdFrame(msg);
        set({ metrics: next.metrics, bands: next.bands, pairs: next.pairs, ts: next.ts });
        break;
      }
      default:
        break;
    }
  },
}));
