import { useDeviceStore } from '@/stores/deviceStore';
import { useSystemStore } from '@/stores/systemStore';
import { useGateway } from '@/hooks/useGateway';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Activity, Battery, Bluetooth, BluetoothOff, Play, Square,
  CircleOff, Radio, Server, Usb, Cable, Terminal, Link, Zap, Info, ScanLine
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
  const { send } = useGateway();

  const streamingCount = Array.from(devices.values()).filter((d) => d.connectionState === 'streaming').length;
  const connectedCount = Array.from(devices.values()).filter((d) => d.connectionState === 'connected' || d.connectionState === 'streaming').length;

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

      {/* System Status */}
      <div className="p-3 border-b border-slate-200 space-y-2">
        <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
          <Server className="w-3 h-3" /> System
        </h2>
        <div className="space-y-1">
          {Object.entries(system.modules).map(([name, active]) => {
            const moduleInfo: Record<string, { label: string; icon: React.ReactNode; desc: string }> = {
              cli: { label: 'EEG Collector', icon: <Terminal className="w-3 h-3" />, desc: 'Main CLI that reads headbands via BLE' },
              lsl_bridge: { label: 'LSL Bridge', icon: <Link className="w-3 h-3" />, desc: 'Forwards EEG data to LSL streams' },
              bandpower_osc: { label: 'Bandpower DSP', icon: <Zap className="w-3 h-3" />, desc: 'Calculates theta/alpha/beta/gamma and sends OSC' },
            };
            const info = moduleInfo[name] || { label: name.replace(/_/g, ' '), icon: null, desc: '' };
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
        {Object.values(system.modules).some((v) => !v) && (
          <div className="flex items-start gap-1 text-[9px] text-slate-400 bg-slate-50 rounded p-1.5 border border-slate-100">
            <Info className="w-3 h-3 mt-0.5 shrink-0" />
            <span>Stopped modules start automatically when you run the CLI.</span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-500">
          <div className="bg-slate-50 rounded p-1 border border-slate-100">
            <div className="text-slate-400">OSC</div>
            <div className="font-mono font-semibold">{system.ports.osc}</div>
          </div>
          <div className="bg-slate-50 rounded p-1 border border-slate-100">
            <div className="text-slate-400">WS</div>
            <div className="font-mono font-semibold">{system.ports.websocket}</div>
          </div>
        </div>
        {/* Bluetooth Adapters */}
        {system.adapters.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Usb className="w-3 h-3" /> Bluetooth Adapters
            </div>
            {system.adapters.map((a) => {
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
            <div className="text-[9px] text-slate-400 leading-tight">
              Adapters are USB Bluetooth dongles used to connect headbands.
              <span className="text-slate-300"> · </span>
              <span className="text-green-600">idle</span> = ready,
              <span className="text-amber-600"> busy</span> = in use
            </div>
          </div>
        )}
      </div>

      {/* Device List */}
      <div className="p-3 border-b border-slate-200 flex-1 overflow-auto">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
            <Radio className="w-3 h-3" /> Devices
          </h2>
          <Badge variant="secondary" className="text-[9px] h-4">{deviceIds.length}</Badge>
        </div>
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
        <div className="text-[9px] text-slate-400 leading-tight">
          Start/Stop controls streaming (sending EEG data).
          Release disconnects devices. Pair prepares new devices for first connection.
        </div>
        <div className="flex items-center justify-between text-[10px] text-slate-500">
          <span>{connectedCount} connected</span>
          <span>{streamingCount} streaming</span>
        </div>
      </div>
    </aside>
  );
}
