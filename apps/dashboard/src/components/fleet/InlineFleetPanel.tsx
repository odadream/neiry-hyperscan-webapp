// Phase 2: compact inline ESP fleet status for the bottom command bar.

import { useMemo } from 'react';
import { Cable } from 'lucide-react';
import { useHealthStore } from '@/stores/healthStore';
import { useDeviceStore } from '@/stores/deviceStore';
import { DEVICE_REGISTRY } from '@/lib/deviceRegistry';

export function InlineFleetPanel() {
  const health = useHealthStore((s) => s.health);
  const devices = useDeviceStore((s) => s.devices);
  const espNodes = useMemo(() => health?.espNodes ?? [], [health?.espNodes]);

  const labelsByModule = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const d of devices.values()) {
      if (!d.moduleId) continue;
      const entry = DEVICE_REGISTRY.find((e) => e.mac.toLowerCase() === d.deviceId.toLowerCase());
      const label = entry?.label ?? d.macShort;
      const arr = map.get(d.moduleId) ?? [];
      arr.push(label);
      map.set(d.moduleId, arr);
    }
    const out = new Map<string, string>();
    for (const [mid, labs] of map) {
      out.set(
        mid,
        [...new Set(labs)].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).join(','),
      );
    }
    return out;
  }, [devices]);

  if (espNodes.length === 0) {
    return (
      <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
        <Cable className="w-3 h-3" />
        ESP idle
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {espNodes.map((n) => {
        const onEdge = labelsByModule.get(n.id) ?? '';
        const conn = n.connected ?? 0;
        const disc = n.discovered ?? 0;
        const healthy = n.healthy;
        const stale = typeof n.silenceMs === 'number' && n.silenceMs > 4000;
        const tone = healthy && !stale ? 'bg-emerald-500' : healthy ? 'bg-amber-500' : 'bg-red-500';
        return (
          <div
            key={n.id}
            className="flex items-center gap-1 rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5"
            title={`${n.id} · ${conn}/${disc} conn · silence ${n.silenceMs ?? '-'}ms`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone}`} />
            <span className="text-[10px] font-mono font-semibold text-slate-700">{n.id}</span>
            <span className="text-[9px] font-mono text-slate-500">
              {conn}/{disc}
            </span>
            {onEdge && <span className="text-[9px] font-mono text-slate-400">{onEdge}</span>}
          </div>
        );
      })}
    </div>
  );
}
