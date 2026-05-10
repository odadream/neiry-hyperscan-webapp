// G-D D-1: top bar with brand, gateway-link badge, recording status pill,
// and the (initially disabled) Reboot All button. The Reboot dialog wires up
// in D-7; until then the button is shown as a faded affordance only.

import { useEffect, useState } from 'react';
import { Activity, Bluetooth, Power, Radio, Menu } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useRecordingStore } from '@/stores/recordingStore';
import { useHealthStore } from '@/stores/healthStore';
import { FEATURES } from '@/lib/features';

interface Props {
  connected: boolean;
  onOpenSidebar: () => void;
  onRebootRequested: () => void;
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function TopBar({ connected, onOpenSidebar, onRebootRequested }: Props) {
  const recording = useRecordingStore((s) => s.recording);
  const startedAt = useRecordingStore((s) => s.startedAt);
  const sessionId = useRecordingStore((s) => s.sessionId);
  const health = useHealthStore((s) => s.health);

  const fps = health?.fps.actual ?? null;
  const degraded = health?.degradation?.active ?? false;

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const recDuration = recording && startedAt ? nowTick - startedAt : 0;
  const clockStr = new Date(nowTick).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-2 shadow-sm">
      <div className="flex items-center gap-3 min-w-0">
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8 shrink-0"
          onClick={onOpenSidebar}
          title="Open system drawer"
        >
          <Menu className="w-4 h-4" />
        </Button>
        <div className="flex items-baseline gap-2 min-w-0">
          <h1 className="text-base font-bold text-slate-900 truncate">Neiry Hyperscan</h1>
          <span className="text-[10px] text-slate-400 font-mono">v3</span>
        </div>
        <Badge
          variant={connected ? 'default' : 'destructive'}
          className={`text-[10px] h-5 gap-1 ${connected ? 'bg-blue-600 hover:bg-blue-600' : ''}`}
        >
          {connected ? <Bluetooth className="w-3 h-3" /> : <Activity className="w-3 h-3" />}
          {connected ? 'Gateway online' : 'Gateway offline'}
        </Badge>
        {fps !== null && (
          <Badge
            variant="outline"
            className={`text-[10px] h-5 gap-1 ${degraded ? 'border-amber-400 text-amber-700' : ''}`}
            title={degraded ? 'Auto-degradation active' : 'Frame clock healthy'}
          >
            {degraded ? '~' : ''}{fps.toFixed(0)} fps
            {degraded && <span className="ml-0.5">·degrade</span>}
          </Badge>
        )}
      </div>
      <div className="flex items-center gap-2">
        {recording && (
          <Badge variant="destructive" className="text-[10px] h-5 gap-1 animate-pulse">
            <Radio className="w-3 h-3" />
            REC {formatDuration(recDuration)}
            {sessionId && (
              <span className="ml-1 font-mono text-[9px] opacity-75 truncate max-w-[140px]">
                {sessionId}
              </span>
            )}
          </Badge>
        )}
        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
          {clockStr}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-[11px] gap-1 border-amber-300 text-amber-700 hover:bg-amber-50"
          onClick={onRebootRequested}
          disabled={!FEATURES.systemReboot}
          title={FEATURES.systemReboot ? 'Reboot all ESP nodes + DSP (sequenced)' : 'Enable systemReboot flag'}
        >
          <Power className="w-3.5 h-3.5" />
          Reboot All
        </Button>
      </div>
    </header>
  );
}
