import { memo } from 'react';
import { useGateway } from '@/hooks/useGateway';
import { Button } from '@/components/ui/button';
import { Play, Square, CircleOff, Cable, RefreshCw } from 'lucide-react';

export const SystemControls = memo(function SystemControls() {
  const { send, connected, connect } = useGateway();

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3">
      <h3 className="text-xs font-semibold text-slate-700 mb-2">Controls</h3>
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          size="sm"
          className="h-7 text-[10px] gap-1 bg-green-600 hover:bg-green-700"
          onClick={() => send({ type: 'command', action: 'start_all' })}
          disabled={!connected}
        >
          <Play className="w-3 h-3" /> Start All
        </Button>
        <Button
          size="sm"
          variant="destructive"
          className="h-7 text-[10px] gap-1"
          onClick={() => send({ type: 'command', action: 'stop_all' })}
          disabled={!connected}
        >
          <Square className="w-3 h-3" /> Stop All
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-[10px] gap-1"
          onClick={() => send({ type: 'command', action: 'release' })}
          disabled={!connected}
        >
          <CircleOff className="w-3 h-3" /> Release
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-[10px] gap-1"
          onClick={() => send({ type: 'command', action: 'pair_mode' })}
          disabled={!connected}
        >
          <Cable className="w-3 h-3" /> Pair Mode
        </Button>
        {!connected && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-[10px] gap-1 col-span-2"
            onClick={connect}
          >
            <RefreshCw className="w-3 h-3" /> Reconnect Gateway
          </Button>
        )}
      </div>
    </div>
  );
});
