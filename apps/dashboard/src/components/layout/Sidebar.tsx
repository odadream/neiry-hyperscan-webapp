import { useState } from 'react';
import { useDeviceStore } from '@/stores/deviceStore';
import { useSystemStore } from '@/stores/systemStore';
import { useHealthStore } from '@/stores/healthStore';
import { useGateway } from '@/hooks/useGateway';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  Activity, Battery, Bluetooth, BluetoothOff, Play, Square,
  CircleOff, Radio, Server, Usb, Cable, Terminal, Link, Zap, ScanLine,
  Eye, EyeOff, Signal, HeartPulse
} from 'lucide-react';

interface Props {
  connected: boolean;
}

const stateColors: Record<string, string> = {
  disconnected: 'bg-gray-400',
  connecting: 'bg-amber-400',
  connected: 'bg-green-500',
  streaming: 'bg-blue-500',
};

export function Sidebar({ connected }: Props) {
  const deviceIds = useDeviceStore((s) => s.deviceIds);
  const devices = useDeviceStore((s) => s.devices);
  const system = useSystemStore();
  const health = useHealthStore((s) => s.health);
  const { send } = useGateway();
  const [showAllAdapters, setShowAllAdapters] = useState(false);

  const streamingCount = Array.from(devices.values()).filter((d) => d.connectionState === 'streaming').length;
  const connectedCount = Array.from(devices.values()).filter((d) => d.connectionState === 'connected' || d.connectionState === 'streaming').length;

  const activeAdapters = system.adapters.filter((a) => a.status === 'ok' || a.status === 'idle' || a.status === 'busy');
  const hiddenAdapterCount = system.adapters.length - activeAdapters.length;
  const displayedAdapters = showAllAdapters ? system.adapters : activeAdapters;

  return (
    <aside className="w-72 bg-white border-r border-slate-200 flex flex-col shrink-0">
      {/* Header */}
      <div className="p-4 border-b border-slate-200">
        <div className="flex items-center gap-2">
          {connected ? <Bluetooth className="w-5 h-5 text-blue-600" /> : <BluetoothOff className="w-5 h-5 text-red-500" />}
          <div>
            <h1 className="text-sm font-bold text-slate-900">Neiry Dashboard</h1>
            <div className="text-[10px] text-slate-500">
              {connected ? 'Gateway connected' : 'Gateway disconnected'}
            </div>
          </div>
        </div>
      </div>

      {/* Stats Bar */}
      <div className="grid grid-cols-3 gap-1 p-3 border-b border-slate-200">
        <div className="bg-slate-50 rounded border border-slate-100 p-1.5 text-center">
          <div className="text-[9px] text-slate-400 uppercase tracking-wider flex items-center justify-center gap-1">
            <ScanLine className="w-2.5 h-2.5" /> Discovered
          </div>
          <div className="text-sm font-bold text-slate-700">{deviceIds.length}</div>
        </div>
        <div className="bg-slate-50 rounded border border-slate-100 p-1.5 text-center">
          <div className="text-[9px] text-slate-400 uppercase tracking-wider flex items-center justify-center gap-1">
            <Signal className="w-2.5 h-2.5" /> Connected
          </div>
          <div className="text-sm font-bold text-slate-700">{connectedCount}</div>
        </div>
        <div className="bg-slate-50 rounded border border-slate-100 p-1.5 text-center">
          <div className="text-[9px] text-slate-400 uppercase tracking-wider flex items-center justify-center gap-1">
            <Activity className="w-2.5 h-2.5" /> Streaming
          </div>
          <div className="text-sm font-bold text-blue-600">{streamingCount}</div>
        </div>
      </div>

      {/* System Status */}
      <div className="p-3 border-b border-slate-200 space-y-2">
        <Tooltip>
          <TooltipTrigger asChild>
            <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1 cursor-help">
              <Server className="w-3 h-3" /> System
            </h2>
          </TooltipTrigger>
          <TooltipContent side="right" className="max-w-52">
            EEG Collector reads BLE data, LSL Bridge forwards to streams, Bandpower DSP calculates frequency bands.
          </TooltipContent>
        </Tooltip>
        <div className="space-y-1">
          {Object.entries(system.modules).map(([name, active]) => {
            const moduleInfo: Record<string, { label: string; icon: React.ReactNode }> = {
              cli: { label: 'EEG Collector', icon: <Terminal className="w-3 h-3" /> },
              lsl_bridge: { label: 'LSL Bridge', icon: <Link className="w-3 h-3" /> },
              bandpower_osc: { label: 'Bandpower DSP', icon: <Zap className="w-3 h-3" /> },
            };
            const info = moduleInfo[name] || { label: name.replace(/_/g, ' '), icon: null };
            return (
              <div key={name} className={`flex items-center justify-between text-[11px] rounded px-2 py-1 border ${active ? 'bg-green-50 border-green-100' : 'bg-slate-50 border-slate-100'}`}>
                <div className="flex items-center gap-1.5">
                  <span className={active ? 'text-green-600' : 'text-slate-400'}>{info.icon}</span>
                  <span className="text-slate-700 font-medium">{info.label}</span>
                </div>
                <Badge variant={active ? 'default' : 'secondary'} className={`text-[9px] h-4 ${active ? 'bg-green-600' : ''}`}>
                  {active ? 'Running' : 'Stopped'}
                </Badge>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-[10px] text-slate-500">
          <div className="bg-slate-50 rounded px-2 py-0.5 border border-slate-100 flex-1 text-center">
            <span className="text-slate-400">OSC </span>
            <span className="font-mono font-semibold">{system.ports.osc}</span>
          </div>
          <div className="bg-slate-50 rounded px-2 py-0.5 border border-slate-100 flex-1 text-center">
            <span className="text-slate-400">WS </span>
            <span className="font-mono font-semibold">{system.ports.websocket}</span>
          </div>
        </div>
      </div>

      {/* G-C: Gateway Health (compact) */}
      {health && (
        <div className="p-3 border-b border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between">
            <Tooltip>
              <TooltipTrigger asChild>
                <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1 cursor-help">
                  <HeartPulse className="w-3 h-3" /> Gateway Health
                </h2>
              </TooltipTrigger>
              <TooltipContent side="right" className="max-w-52">
                Live Gateway metrics: frame rate, jitter, WebSocket queue / drops, ESP32 fleet freshness. Pushed at 1 Hz via gateway.health.v1.
              </TooltipContent>
            </Tooltip>
            <div className="flex items-center gap-1">
              <Badge
                variant={health.mode === 'normal' ? 'default' : 'destructive'}
                className={`text-[9px] h-4 ${health.mode === 'normal' ? 'bg-green-600' : ''}`}
                title="Heuristic load signal (fps vs nominal, P2 burst). Distinct from applied G-C.5 degradation."
              >
                {health.mode}
              </Badge>
              {health.degradation.active && (
                <Badge variant="outline" className="text-[9px] h-4 border-amber-400 text-amber-800" title="G-C.5 auto-degradation applied (halved frame rate, reduced sync, tight P2)">
                  degrade
                </Badge>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-slate-500">
            <div className="bg-slate-50 rounded px-2 py-0.5 border border-slate-100 flex-1 text-center">
              <span className="text-slate-400">FPS </span>
              <span className="font-mono font-semibold">
                {health.fps.actual.toFixed(0)}/{health.fps.target}
              </span>
            </div>
            <div className="bg-slate-50 rounded px-2 py-0.5 border border-slate-100 flex-1 text-center">
              <span className="text-slate-400">Jitter </span>
              <span className="font-mono font-semibold">{health.fps.jitterMs.toFixed(1)}ms</span>
            </div>
          </div>
          <div className="flex items-center gap-2 text-[10px] text-slate-500">
            <div className="bg-slate-50 rounded px-2 py-0.5 border border-slate-100 flex-1 text-center">
              <span className="text-slate-400">WS </span>
              <span className="font-mono font-semibold">{health.ws.clientCount}</span>
              <span className="text-slate-400"> · drops </span>
              <span className="font-mono font-semibold">
                {health.qos.p0Dropped + health.qos.p2Dropped}
              </span>
            </div>
          </div>
          {health.espNodes.length > 0 && (
            <div className="space-y-0.5 pt-0.5">
              {health.espNodes.map((n) => (
                <div
                  key={n.id}
                  className={`flex items-center justify-between text-[10px] rounded px-2 py-0.5 border ${
                    n.healthy ? 'bg-green-50 border-green-100' : 'bg-red-50 border-red-100'
                  }`}
                >
                  <span className="text-slate-700 font-mono">{n.id}</span>
                  <span className="text-slate-500 font-mono">
                    {n.connected ?? 0}/{n.discovered ?? 0}
                    {n.silenceMs !== null && n.silenceMs >= 0
                      ? ` · ${n.silenceMs > 9999 ? '>9s' : `${n.silenceMs}ms`}`
                      : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bluetooth Adapters */}
      {system.adapters.length > 0 && (
        <div className="p-3 border-b border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between">
            <Tooltip>
              <TooltipTrigger asChild>
                <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1 cursor-help">
                  <Usb className="w-3 h-3" /> Bluetooth Adapters
                </h2>
              </TooltipTrigger>
              <TooltipContent side="right" className="max-w-52">
                USB Bluetooth dongles used to connect headbands. Idle = ready, Busy = in use.
              </TooltipContent>
            </Tooltip>
            {hiddenAdapterCount > 0 && (
              <button
                onClick={() => setShowAllAdapters((v) => !v)}
                className="text-[9px] text-slate-400 hover:text-slate-600 flex items-center gap-0.5 transition-colors"
                title={showAllAdapters ? 'Hide offline adapters' : 'Show all adapters'}
              >
                {showAllAdapters ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                {showAllAdapters ? 'Active only' : `Show all (${system.adapters.length})`}
              </button>
            )}
          </div>
          <div className="space-y-1">
            {displayedAdapters.map((a) => {
              const isLinux = a.name.startsWith('Linux:');
              const shortName = a.name.replace(/^(Linux|Win):/, '');
              return (
                <div key={a.name} className="flex items-center justify-between bg-slate-50 rounded px-2 py-1 border border-slate-100">
                  <div className="flex items-center gap-1.5">
                    <span className={`text-[9px] px-1 rounded ${isLinux ? 'bg-orange-100 text-orange-700' : 'bg-blue-100 text-blue-700'}`}>
                      {isLinux ? 'Pi' : 'PC'}
                    </span>
                    <span className="text-[10px] text-slate-700 font-mono">{shortName}</span>
                  </div>
                  <Badge variant="outline" className={`text-[9px] h-4 ${
                    a.status === 'ok' || a.status === 'idle' ? 'text-green-600 border-green-300' :
                    a.status === 'busy' ? 'text-amber-600 border-amber-300' :
                    'text-red-600 border-red-300'
                  }`}>
                    {a.status}
                  </Badge>
                </div>
              );
            })}
          </div>
          {!showAllAdapters && hiddenAdapterCount > 0 && (
            <div className="text-[9px] text-slate-400 text-center">
              {hiddenAdapterCount} offline adapter{hiddenAdapterCount > 1 ? 's' : ''} hidden
            </div>
          )}
        </div>
      )}

      {/* Device List */}
      <div className="p-3 border-b border-slate-200 flex-1 overflow-auto">
        <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1 mb-2">
          <Radio className="w-3 h-3" /> Devices
        </h2>
        <div className="space-y-2">
          {deviceIds.length === 0 && (
            <div className="text-[11px] text-slate-400 text-center py-4">No devices detected</div>
          )}
          {deviceIds.map((id) => {
            const d = devices.get(id)!;
            return (
              <div key={id} className="bg-slate-50 rounded p-2 border border-slate-100 space-y-1">
                <div className="flex items-center gap-1.5">
                  <div className={`w-2 h-2 rounded-full ${stateColors[d.connectionState] || 'bg-gray-400'}`} />
                  <span className="text-xs font-medium text-slate-900 truncate">{d.name}</span>
                  <span className="text-[9px] text-slate-400 ml-auto">{d.macShort}</span>
                </div>
                <div className="flex items-center gap-2 text-[10px]">
                  <span className="text-slate-500">S/N {d.serial}</span>
                  {d.battery !== null && (
                    <div className="flex items-center gap-1 flex-1">
                      <Battery className={`w-3 h-3 ${d.battery > 20 ? 'text-green-600' : 'text-red-500'}`} />
                      <Progress value={d.battery} className="h-1 flex-1" />
                      <span className="text-slate-500 w-6 text-right">{Math.round(d.battery)}%</span>
                    </div>
                  )}
                </div>
                {d.connectionState === 'streaming' && (
                  <div className="flex items-center gap-1 text-[9px] text-blue-600">
                    <Activity className="w-3 h-3 animate-pulse" />
                    {d.stats.effectiveSampleRate.toFixed(0)} Hz · {d.stats.packetLossPercent.toFixed(1)}% loss
                    {d.source === 'esp32' && (
                      <span
                        className="ml-auto font-mono text-[9px] text-slate-500 border border-slate-300 rounded px-1 py-0"
                        title={`ESP bridge auto-started streaming after MTU exchange (module ${d.moduleId ?? '?'}). Start All / Stop All still work; this chip just explains why the card became 'streaming' without an operator click.`}
                      >
                        ESP auto-stream
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Controls */}
      <div className="p-3 border-t border-slate-200 space-y-2">
        <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">Controls</h2>
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            size="sm"
            className="h-7 text-[10px] gap-1 bg-green-600 hover:bg-green-700"
            onClick={() => send({ type: 'command', action: 'start_all' })}
            disabled={!connected || deviceIds.length === 0}
            title="Start EEG streaming on all connected devices"
          >
            <Play className="w-3 h-3" /> Start All
          </Button>
          <Button
            size="sm"
            variant="destructive"
            className="h-7 text-[10px] gap-1"
            onClick={() => send({ type: 'command', action: 'stop_all' })}
            disabled={!connected || streamingCount === 0}
            title="Stop EEG streaming on all devices"
          >
            <Square className="w-3 h-3" /> Stop All
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-[10px] gap-1"
            onClick={() => send({ type: 'command', action: 'release' })}
            disabled={!connected || deviceIds.length === 0}
            title="Disconnect all devices and free BLE adapter"
          >
            <CircleOff className="w-3 h-3" /> Release
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-[10px] gap-1"
            onClick={() => send({ type: 'command', action: 'pair_mode' })}
            disabled={!connected}
            title="Put devices in Bluetooth pairing mode"
          >
            <Cable className="w-3 h-3" /> Pair
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-7 text-[10px] gap-1 col-span-2"
            onClick={() => send({ type: 'command', action: 'scan' })}
            disabled={!connected}
            title="Restart CLI and scan for newly powered-on devices"
          >
            <ScanLine className="w-3 h-3" /> Scan / Restart
          </Button>
        </div>
      </div>
    </aside>
  );
}
