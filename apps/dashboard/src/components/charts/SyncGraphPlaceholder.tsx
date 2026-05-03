// Placeholder rendered in the bottom-left tile while D-2 (Cytoscape graph) is
// pending. Shows the most recent sync matrix in a tabular form so we can still
// see live data without the dependency.

import { Network } from 'lucide-react';
import { useSyncMatrixStore } from '@/stores/syncMatrixStore';

export function SyncGraphPlaceholder() {
  const metrics = useSyncMatrixStore((s) => s.metrics);
  const bands = useSyncMatrixStore((s) => s.bands);
  const pairs = useSyncMatrixStore((s) => s.pairs);
  const ts = useSyncMatrixStore((s) => s.ts);

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3 h-full overflow-auto">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          <Network className="w-3.5 h-3.5" />
          Sync Graph (D-2 placeholder)
        </h3>
        <span className="text-[10px] text-slate-400 font-mono">
          {pairs.length} pairs · {bands.join('/')}
        </span>
      </div>
      {pairs.length === 0 ? (
        <div className="text-center text-xs text-slate-400 py-12">
          awaiting sync pairs from td.frame.v1.sync or sync.matrix.v1
        </div>
      ) : (
        <div className="space-y-1 text-[10px] font-mono">
          <div className="grid grid-cols-[80px_1fr] gap-2 text-slate-500 border-b border-slate-100 pb-1">
            <span>pair</span>
            <span>{metrics[0] ?? 'metric'} · {bands.join(' / ')}</span>
          </div>
          {pairs.slice(0, 24).map((p) => {
            const m0 = metrics[0];
            const perBand = m0 ? p.v[m0] : undefined;
            return (
              <div
                key={`${p.a}_${p.b}`}
                className="grid grid-cols-[80px_1fr] gap-2 text-slate-700"
              >
                <span className="truncate">
                  {p.a} ↔ {p.b}
                </span>
                <span className="text-slate-500">
                  {bands.map((b) => `${b[0]}=${(perBand?.[b] ?? 0).toFixed(2)}`).join(' ')}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div className="mt-3 text-[9px] text-slate-300 text-right">
        ts {ts ? new Date(ts).toLocaleTimeString() : '—'}
      </div>
    </div>
  );
}
