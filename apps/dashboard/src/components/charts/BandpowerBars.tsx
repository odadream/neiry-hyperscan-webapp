import { memo } from 'react';
import { useDeviceStore } from '@/stores/deviceStore';

const BANDS = ['theta', 'alpha', 'beta', 'gamma'] as const;
const BAND_COLORS: Record<string, string> = {
  theta: '#d97706', // amber-600
  alpha: '#2563eb', // blue-600
  beta: '#9333ea',  // purple-600
  gamma: '#db2777', // pink-600
};

export const BandpowerBars = memo(function BandpowerBars() {
  const devices = useDeviceStore((s) => s.devices);
  const deviceIds = useDeviceStore((s) => s.deviceIds);

  if (deviceIds.length === 0) {
    return (
      <div className="bg-slate-50 rounded-lg border border-slate-200 p-4 text-center text-sm text-slate-400">
        No devices for bandpower display
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3">
      <h3 className="text-xs font-semibold text-slate-700 mb-3">Bandpower (θ α β γ)</h3>
      <div className="space-y-3">
        {deviceIds.map((id: string) => {
          const dev = devices.get(id)!;
          const bp = dev.bandpower;
          if (!bp) return null;
          return (
            <div key={id} className="space-y-1">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-medium text-slate-700">{dev.name}</span>
                <span className="text-slate-400 font-mono">{dev.macShort}</span>
              </div>
              <div className="flex gap-1 h-4">
                {BANDS.map((band) => {
                  const val = bp[band];
                  const pct = Math.min(Math.max(val * 100, 2), 100);
                  return (
                    <div
                      key={band}
                      className="rounded-sm flex items-center justify-center text-[8px] text-white font-medium overflow-hidden"
                      style={{ width: `${pct}%`, backgroundColor: BAND_COLORS[band], minWidth: '20px' }}
                      title={`${band}: ${val.toFixed(3)}`}
                    >
                      {pct > 15 ? band[0].toUpperCase() : ''}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
