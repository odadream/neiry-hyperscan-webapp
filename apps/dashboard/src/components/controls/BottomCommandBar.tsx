// Phase 2: bottom command bar — Connect All / Start All / Stop All / Emergency Stop.

import { Zap, Play, Square, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InlineFleetPanel } from '@/components/fleet/InlineFleetPanel';
import type { DispatchCommandFn } from '@/hooks/useGateway';

interface Props {
  dispatchCommand: DispatchCommandFn;
  connected: boolean;
}

export function BottomCommandBar({ dispatchCommand, connected }: Props) {
  return (
    <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-1.5 flex items-center justify-between gap-3">
      <InlineFleetPanel />

      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          className="h-7 text-[11px] gap-1"
          disabled={!connected}
          onClick={() => dispatchCommand('global', 'connect_all')}
        >
          <Zap className="w-3.5 h-3.5" />
          Conn All
        </Button>
        <Button
          size="sm"
          className="h-7 text-[11px] gap-1 bg-green-600 hover:bg-green-700"
          disabled={!connected}
          onClick={() => dispatchCommand('global', 'start_all')}
        >
          <Play className="w-3.5 h-3.5" />
          Start All
        </Button>
        <Button
          size="sm"
          variant="destructive"
          className="h-7 text-[11px] gap-1"
          disabled={!connected}
          onClick={() => dispatchCommand('global', 'stop_all')}
        >
          <Square className="w-3.5 h-3.5" />
          Stop All
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-[11px] gap-1 border-red-300 text-red-700 hover:bg-red-50"
          disabled={!connected}
          onClick={() => dispatchCommand('global', 'disconnect_all')}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          Emergency
        </Button>
      </div>
    </div>
  );
}
