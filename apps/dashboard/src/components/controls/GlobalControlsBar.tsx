// G-D D-1: global control bar that emits scoped commands. Until Gateway adds
// the new scope/action router (D-3) these may be no-ops on the server side; the
// UI still produces a consistent stream of commands so the wiring is exercised.

import { useCallback } from 'react';
import {
  ScanLine,
  Link,
  CircleOff,
  Play,
  Square,
  KeyRound,
  Unlock,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useDeviceStore } from '@/stores/deviceStore';
import { useCommandStore } from '@/stores/commandStore';
import type { DispatchCommandFn } from '@/hooks/useGateway';

interface Props {
  dispatchCommand: DispatchCommandFn;
  connected: boolean;
}

interface ControlButton {
  action: string;
  label: string;
  icon: React.ReactNode;
  variant?: 'default' | 'outline' | 'destructive' | 'secondary';
  className?: string;
}

const BUTTONS: ControlButton[] = [
  { action: 'scan', label: 'Scan', icon: <ScanLine className="w-3.5 h-3.5" />, variant: 'outline' },
  {
    action: 'connect_all',
    label: 'Connect All',
    icon: <Link className="w-3.5 h-3.5" />,
    className: 'bg-blue-600 hover:bg-blue-700',
  },
  {
    action: 'disconnect_all',
    label: 'Disconnect All',
    icon: <CircleOff className="w-3.5 h-3.5" />,
    variant: 'outline',
  },
  {
    action: 'start_all',
    label: 'Start All',
    icon: <Play className="w-3.5 h-3.5" />,
    className: 'bg-green-600 hover:bg-green-700',
  },
  {
    action: 'stop_all',
    label: 'Stop All',
    icon: <Square className="w-3.5 h-3.5" />,
    variant: 'destructive',
  },
  { action: 'pair_mode', label: 'Pair Mode', icon: <KeyRound className="w-3.5 h-3.5" />, variant: 'outline' },
  { action: 'release', label: 'Release', icon: <Unlock className="w-3.5 h-3.5" />, variant: 'outline' },
];

export function GlobalControlsBar({ dispatchCommand, connected }: Props) {
  const deviceCount = useDeviceStore((s) => s.deviceCount);
  const devices = useDeviceStore((s) => s.devices);
  const lastError = useCommandStore((s) => s.lastError);
  const pendingById = useCommandStore((s) => s.pendingById);
  const pendingGlobalActions = new Set(
    Object.values(pendingById)
      .filter((p) => p.scope === 'global')
      .map((p) => p.action),
  );

  let streamingCount = 0;
  let connectedCount = 0;
  for (const d of devices.values()) {
    if (d.connectionState === 'streaming') streamingCount++;
    if (d.connectionState === 'connected' || d.connectionState === 'streaming') connectedCount++;
  }

  const run = useCallback(
    (action: string): void => {
      dispatchCommand('global', action);
    },
    [dispatchCommand],
  );

  return (
    <div className="border-b border-slate-200 bg-white px-4 py-2 flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-1.5 flex-wrap">
        {BUTTONS.map((b) => {
          const pending = pendingGlobalActions.has(b.action);
          return (
            <Button
              key={b.action}
              size="sm"
              variant={b.variant ?? 'default'}
              className={`h-7 text-[11px] gap-1 ${b.className ?? ''}`}
              onClick={() => run(b.action)}
              disabled={!connected || pending}
              title={`${b.label} (global ${b.action})`}
            >
              {pending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : b.icon}
              <span>{b.label}</span>
            </Button>
          );
        })}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-[11px] gap-1"
          onClick={() => run('rescan')}
          disabled={!connected || pendingGlobalActions.has('rescan')}
          title="Restart scanner only"
        >
          {pendingGlobalActions.has('rescan') ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RotateCcw className="w-3.5 h-3.5" />
          )}
          Rescan
        </Button>
      </div>
      <div className="flex flex-col items-end gap-1">
        {lastError && (
          <span className="text-[10px] text-amber-700 max-w-[280px] text-right truncate" title={lastError}>
            {lastError}
          </span>
        )}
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
    </div>
  );
}
