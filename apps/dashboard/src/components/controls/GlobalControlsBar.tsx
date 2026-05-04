// G-D D-1: global control bar that emits scoped commands. Until Gateway adds
// the new scope/action router (D-3) these may be no-ops on the server side; the
// UI still produces a consistent stream of commands so the wiring is exercised.

import { useState, useCallback } from 'react';
import { ScanLine, Link, CircleOff, Play, Square, KeyRound, Unlock, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useDeviceStore } from '@/stores/deviceStore';
import type { CommandScope } from '@/lib/protocol';

interface Props {
  send: (msg: object) => void;
  connected: boolean;
}

interface ControlButton {
  action: string;
  label: string;
  icon: React.ReactNode;
  variant?: 'default' | 'outline' | 'destructive' | 'secondary';
  className?: string;
  scope?: CommandScope;
}

const BUTTONS: ControlButton[] = [
  { action: 'scan', label: 'Scan', icon: <ScanLine className="w-3.5 h-3.5" />, variant: 'outline' },
  { action: 'connect_all', label: 'Connect All', icon: <Link className="w-3.5 h-3.5" />, className: 'bg-blue-600 hover:bg-blue-700' },
  { action: 'disconnect_all', label: 'Disconnect All', icon: <CircleOff className="w-3.5 h-3.5" />, variant: 'outline' },
  { action: 'start_all', label: 'Start All', icon: <Play className="w-3.5 h-3.5" />, className: 'bg-green-600 hover:bg-green-700' },
  { action: 'stop_all', label: 'Stop All', icon: <Square className="w-3.5 h-3.5" />, variant: 'destructive' },
  { action: 'pair_mode', label: 'Pair Mode', icon: <KeyRound className="w-3.5 h-3.5" />, variant: 'outline' },
  { action: 'release', label: 'Release', icon: <Unlock className="w-3.5 h-3.5" />, variant: 'outline' },
];

export function GlobalControlsBar({ send, connected }: Props) {
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const deviceCount = useDeviceStore((s) => s.deviceCount);
  const devices = useDeviceStore((s) => s.devices);

  let streamingCount = 0;
  let connectedCount = 0;
  for (const d of devices.values()) {
    if (d.connectionState === 'streaming') streamingCount++;
    if (d.connectionState === 'connected' || d.connectionState === 'streaming') connectedCount++;
  }

  const dispatch = useCallback((action: string): void => {
    setPendingAction(action);
    const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    send({ type: 'command', scope: 'global', action, id });
    setTimeout(() => setPendingAction((prev) => (prev === action ? null : prev)), 1500);
  }, [send]);

  return (
    <div className="border-b border-slate-200 bg-white px-4 py-2 flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        {BUTTONS.map((b) => (
          <Button
            key={b.action}
            size="sm"
            variant={b.variant ?? 'default'}
            className={`h-7 text-[11px] gap-1 ${b.className ?? ''} ${pendingAction === b.action ? 'opacity-60' : ''}`}
            onClick={() => dispatch(b.action)}
            disabled={!connected}
            title={`${b.label} (global ${b.action})`}
          >
            {b.icon}
            <span>{b.label}</span>
          </Button>
        ))}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-[11px] gap-1"
          onClick={() => dispatch('rescan')}
          disabled={!connected}
          title="Restart scanner only"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Rescan
        </Button>
      </div>
      <div className="flex items-center gap-2 text-[11px] text-slate-500">
        <Badge variant="outline" className="text-[10px] h-5 font-mono">
          known: {deviceCount}
        </Badge>
        <Badge variant="outline" className="text-[10px] h-5 font-mono border-blue-300 text-blue-700">
          conn: {connectedCount}
        </Badge>
        <Badge variant="outline" className="text-[10px] h-5 font-mono border-green-300 text-green-700">
          stream: {streamingCount}
        </Badge>
      </div>
    </div>
  );
}
