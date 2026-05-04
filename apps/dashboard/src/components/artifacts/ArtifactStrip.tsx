import { memo, useEffect, useMemo, useState } from 'react';

import type { ArtifactEntry } from '@/stores/artifactStore';

const KIND_COLOR: Record<string, string> = {
  blink: 'bg-sky-500',
  jaw_clench: 'bg-violet-500',
  saturation: 'bg-red-500',
  baseline_drift: 'bg-amber-500',
};

interface Props {
  events: ArtifactEntry[];
}

export const ArtifactStrip = memo(function ArtifactStrip({ events }: Props) {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);

  const windowMs = 60_000;

  const ticks = useMemo(() => {
    return events
      .filter((e) => clock - e.ts <= windowMs)
      .slice(-48)
      .map((e) => ({
        ...e,
        x: Math.min(100, Math.max(0, ((clock - e.ts) / windowMs) * 100)),
      }));
  }, [events, clock]);

  if (ticks.length === 0) {
    return (
      <div className="text-[9px] text-slate-400 border-t border-slate-100 pt-1 mt-1">
        No artifacts (60s)
      </div>
    );
  }

  return (
    <div className="border-t border-slate-100 pt-1 mt-1 space-y-0.5">
      <div className="text-[9px] text-slate-500 font-medium">Artifacts (60s)</div>
      <div className="relative h-3 rounded bg-slate-100 overflow-hidden">
        {ticks.map((e, i) => (
          <div
            key={`${e.ts}-${i}`}
            className={`absolute top-0.5 bottom-0.5 w-0.5 rounded-sm ${
              KIND_COLOR[e.kind] ?? 'bg-slate-400'
            }`}
            style={{ left: `${100 - e.x}%` }}
            title={`${e.kind} @${new Date(e.ts).toLocaleTimeString()}`}
          />
        ))}
      </div>
    </div>
  );
});
