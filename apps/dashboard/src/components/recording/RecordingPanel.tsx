import { memo, useEffect, useState } from 'react';
import { Radio, Square, CirclePlay } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useRecordingStore } from '@/stores/recordingStore';
import { DEVICE_REGISTRY } from '@/lib/deviceRegistry';

interface Props {
  send: (msg: object) => void;
  connected: boolean;
}

export const RecordingPanel = memo(function RecordingPanel({ send, connected }: Props) {
  const sessionId = useRecordingStore((s) => s.sessionId);
  const recording = useRecordingStore((s) => s.recording);
  const path = useRecordingStore((s) => s.path);
  const startedAt = useRecordingStore((s) => s.startedAt);
  const selected = useRecordingStore((s) => s.selectedDeviceIds);
  const autoOnStream = useRecordingStore((s) => s.autoOnStream);
  const toggleDevice = useRecordingStore((s) => s.toggleDevice);
  const setAutoOnStream = useRecordingStore((s) => s.setAutoOnStream);

  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  const dur =
    recording && startedAt != null ? Math.max(0, Math.floor((clock - startedAt) / 1000)) : 0;

  function start(): void {
    send({
      type: 'command',
      scope: 'session',
      action: 'start',
      params: {
        devices: selected.length ? selected : undefined,
        auto: autoOnStream,
      },
      id: `rec-start-${Date.now()}`,
    });
  }

  function stop(): void {
    send({
      type: 'command',
      scope: 'session',
      action: 'stop',
      id: `rec-stop-${Date.now()}`,
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm">
      <div className="flex items-center gap-2">
        <Radio className={`w-4 h-4 ${recording ? 'text-red-500 animate-pulse' : 'text-slate-300'}`} />
        <span className="font-semibold text-slate-800">Session</span>
        {recording ? (
          <Button size="sm" variant="destructive" className="h-7 text-[11px] gap-1" onClick={stop}>
            <Square className="w-3 h-3" /> Stop All
          </Button>
        ) : (
          <Button
            size="sm"
            className="h-7 text-[11px] gap-1 bg-red-600 hover:bg-red-700"
            onClick={start}
            disabled={!connected}
          >
            <CirclePlay className="w-3 h-3" /> Start All
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2 border-l border-slate-200 pl-3">
        <Switch
          id="auto-rec"
          checked={autoOnStream}
          onCheckedChange={(c) => setAutoOnStream(!!c)}
        />
        <Label htmlFor="auto-rec" className="text-[11px] text-slate-600 cursor-pointer">
          Auto-on-stream
        </Label>
      </div>
      {recording && (
        <span className="text-[11px] font-mono text-slate-600">
          {dur}s {sessionId && <span className="opacity-70">· {sessionId}</span>}
        </span>
      )}
      {path && (
        <span className="text-[10px] text-slate-400 truncate max-w-[220px]" title={path}>
          {path}
        </span>
      )}
      <div className="flex flex-wrap gap-2 border-l border-slate-200 pl-3">
        <span className="text-[10px] text-slate-500 w-full">Record devices</span>
        {DEVICE_REGISTRY.filter((d) => d.serial !== 'tbd').map((d) => (
          <label key={d.mac} className="flex items-center gap-1 text-[10px] cursor-pointer">
            <input
              type="checkbox"
              className="rounded border-slate-300"
              checked={selected.includes(d.mac)}
              onChange={() => toggleDevice(d.mac)}
            />
            {d.label}
          </label>
        ))}
      </div>
    </div>
  );
});
