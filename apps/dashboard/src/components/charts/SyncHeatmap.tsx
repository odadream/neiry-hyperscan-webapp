import { memo } from 'react';
import { useDeviceStore } from '@/stores/deviceStore';

interface Props {
  metric?: 'plv' | 'wpli' | 'coherence' | 'rhythm_match';
  band?: string;
}

function metricRecord(
  pair: {
    plv: Record<string, number>;
    wpli: Record<string, number>;
    coherence: Record<string, number>;
    rhythmMatch: Record<string, number>;
  },
  metric: Props['metric'],
): Record<string, number> | undefined {
  if (metric === 'plv') return pair.plv;
  if (metric === 'wpli') return pair.wpli;
  if (metric === 'coherence') return pair.coherence;
  if (metric === 'rhythm_match') return pair.rhythmMatch;
  return undefined;
}

const bandColors: Record<string, string> = {
  theta: 'bg-amber-500',
  alpha: 'bg-blue-500',
  beta: 'bg-purple-500',
  gamma: 'bg-pink-500',
};

export const SyncHeatmap = memo(function SyncHeatmap({ metric = 'plv', band = 'alpha' }: Props) {
  const syncPairs = useDeviceStore((s) => s.syncPairs);
  const devices = useDeviceStore((s) => s.devices);
  const deviceIds = useDeviceStore((s) => s.deviceIds);

  if (syncPairs.length === 0 || deviceIds.length < 2) {
    return (
      <div className="bg-slate-50 rounded-lg border border-slate-200 p-4 text-center text-sm text-slate-400">
        Connect 2+ devices to see neurosync metrics
      </div>
    );
  }

  const ids = deviceIds;
  const n = ids.length;

  // Build matrix
  const matrix: (number | null)[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => null)
  );

  for (const pair of syncPairs) {
    const [a, b] = pair.devices;
    const rec = metricRecord(pair, metric);
    const val = rec?.[band];
    if (val === undefined) continue;
    const i = ids.indexOf(a);
    const j = ids.indexOf(b);
    if (i >= 0 && j >= 0) {
      matrix[i][j] = val;
      matrix[j][i] = val;
    }
  }

  const getColor = (val: number | null) => {
    if (val === null) return 'bg-slate-100';
    const intensity = Math.min(Math.max(val, 0), 1);
    if (intensity < 0.3) return 'bg-slate-200';
    if (intensity < 0.5) return 'bg-slate-300';
    if (intensity < 0.7) return 'bg-slate-400';
    return 'bg-slate-500';
  };

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold text-slate-700">
          Neurosync — {metric.replaceAll('_', ' ').toUpperCase()} ({band})
        </h3>
        <div className="flex gap-1">
          {['theta', 'alpha', 'beta', 'gamma'].map((b) => (
            <div key={b} className={`w-2 h-2 rounded-full ${bandColors[b]}`} title={b} />
          ))}
        </div>
      </div>
      <div className="overflow-auto">
        <div className="inline-grid gap-0.5" style={{ gridTemplateColumns: `repeat(${n + 1}, minmax(40px, 1fr))` }}>
          {/* Header row */}
          <div />
          {ids.map((id) => (
            <div key={id} className="text-[9px] text-slate-500 text-center truncate px-1">
              {devices.get(id)?.macShort || id.slice(-4)}
            </div>
          ))}
          {/* Rows */}
          {ids.map((rowId, i) => (
            <>
              <div key={`label-${rowId}`} className="text-[9px] text-slate-500 text-right truncate px-1 self-center">
                {devices.get(rowId)?.macShort || rowId.slice(-4)}
              </div>
              {ids.map((colId, j) => (
                <div
                  key={`${rowId}-${colId}`}
                  className={`h-8 rounded flex items-center justify-center text-[10px] font-mono ${getColor(matrix[i][j])} ${matrix[i][j] !== null ? 'text-white' : 'text-slate-400'}`}
                  title={matrix[i][j] !== null ? `${matrix[i][j]!.toFixed(3)}` : 'N/A'}
                >
                  {matrix[i][j] !== null ? matrix[i][j]!.toFixed(2) : '—'}
                </div>
              ))}
            </>
          ))}
        </div>
      </div>
    </div>
  );
});
