import { useState, memo } from 'react';
import type { DeviceUIState } from '@/lib/protocol';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

import { Button } from '@/components/ui/button';
import { EEGCanvas } from '@/components/charts/EEGCanvas';
import {
  Battery, Wifi, Zap, Play, Square, CircleOff, ScanLine
} from 'lucide-react';

interface Props {
  device: DeviceUIState;
  onCheckImpedance: (deviceId: string) => void;
}

const stateConfig: Record<string, { label: string; color: string; bg: string }> = {
  disconnected: { label: 'Disconnected', color: 'text-gray-600', bg: 'bg-gray-100' },
  connecting: { label: 'Connecting', color: 'text-amber-600', bg: 'bg-amber-50' },
  connected: { label: 'Connected', color: 'text-green-600', bg: 'bg-green-50' },
  streaming: { label: 'Streaming', color: 'text-blue-600', bg: 'bg-blue-50' },
};

const channelModeLabels: Record<string, string> = {
  monopolar: 'Mono (O1, T3, T4, O2)',
  bipolar: 'Bipolar (O1-T3, O2-T4)',
};

function DevicePanelInner({ device, onCheckImpedance }: Props) {
  const [showImpedance, setShowImpedance] = useState(false);
  const cfg = stateConfig[device.connectionState] || stateConfig.disconnected;

  return (
    <Card className="bg-white border-slate-200 shadow-sm">
      {/* Header */}
      <CardHeader className="pb-2 pt-3 px-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Badge className={`text-[10px] h-5 ${cfg.bg} ${cfg.color} border-0`}>
              {cfg.label}
            </Badge>
            <span className="text-sm font-bold text-slate-900">{device.name}</span>
            <span className="text-[10px] text-slate-400 font-mono">{device.macShort}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {device.rssi !== null && (
              <div className="flex items-center gap-0.5 text-[10px] text-slate-500">
                <Wifi className="w-3 h-3" />
                {device.rssi} dBm
              </div>
            )}
            {device.battery !== null && (
              <div className="flex items-center gap-1">
                <Battery className={`w-3.5 h-3.5 ${device.battery > 20 ? 'text-green-600' : 'text-red-500'}`} />
                <span className="text-[10px] text-slate-600 w-6 text-right">{Math.round(device.battery)}%</span>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-slate-500">
          <span>S/N <span className="font-mono font-medium text-slate-700">{device.serial}</span></span>
          <span className="text-slate-300">|</span>
          <span>{channelModeLabels[device.channelMode] || device.channelMode}</span>
          {device.color && (
            <>
              <span className="text-slate-300">|</span>
              <span className="capitalize">{device.color}</span>
            </>
          )}
        </div>
      </CardHeader>

      <CardContent className="px-3 pb-3 space-y-3">
        {/* EEG Chart */}
        <EEGCanvas device={device} />

        {/* Stats Row */}
        <div className="grid grid-cols-4 gap-2">
          <div className="bg-slate-50 rounded p-2 border border-slate-100 text-center">
            <div className="text-[9px] text-slate-500">Packets</div>
            <div className="font-mono font-bold text-sm text-slate-900">{device.stats.packetsReceived.toLocaleString()}</div>
          </div>
          <div className="bg-slate-50 rounded p-2 border border-slate-100 text-center">
            <div className="text-[9px] text-slate-500">Loss</div>
            <div className={`font-mono font-bold text-sm ${device.stats.packetLossPercent > 1 ? 'text-red-600' : 'text-green-600'}`}>
              {device.stats.packetLossPercent.toFixed(2)}%
            </div>
          </div>
          <div className="bg-slate-50 rounded p-2 border border-slate-100 text-center">
            <div className="text-[9px] text-slate-500">Rate</div>
            <div className="font-mono font-bold text-sm text-slate-900">{device.stats.effectiveSampleRate.toFixed(0)} Hz</div>
          </div>
          <div className="bg-slate-50 rounded p-2 border border-slate-100 text-center">
            <div className="text-[9px] text-slate-500">Buffer</div>
            <div className="font-mono font-bold text-sm text-slate-900">
              {Object.values(device.eegBuffers)[0]?.length || 0}
            </div>
          </div>
        </div>

        {/* Bandpower */}
        {device.bandpower && (
          <div className="space-y-1">
            <div className="text-[9px] text-slate-500 font-medium">Bandpower</div>
            <div className="grid grid-cols-4 gap-1.5">
              {(['theta', 'alpha', 'beta', 'gamma'] as const).map((band) => {
                const val = device.bandpower![band];
                const pct = Math.min(Math.max(val * 100, 0), 100);
                const colors: Record<string, string> = {
                  theta: 'bg-amber-500',
                  alpha: 'bg-blue-500',
                  beta: 'bg-purple-500',
                  gamma: 'bg-pink-500',
                };
                return (
                  <div key={band} className="bg-slate-50 rounded p-1.5 border border-slate-100">
                    <div className="flex items-center justify-between text-[9px] mb-0.5">
                      <span className="text-slate-500 uppercase">{band}</span>
                      <span className="font-mono text-slate-700">{val.toFixed(2)}</span>
                    </div>
                    <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div className={`h-full ${colors[band]} rounded-full`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="flex flex-wrap gap-1.5">
          {device.connectionState === 'disconnected' && (
            <Button size="sm" className="h-6 text-[10px] gap-1">
              <Zap className="w-3 h-3" /> Connect
            </Button>
          )}
          {(device.connectionState === 'connected' || device.connectionState === 'streaming') && (
            <Button size="sm" variant="outline" className="h-6 text-[10px] gap-1">
              <CircleOff className="w-3 h-3" /> Disconnect
            </Button>
          )}
          {device.connectionState === 'connected' && (
            <Button size="sm" className="h-6 text-[10px] gap-1 bg-green-600 hover:bg-green-700">
              <Play className="w-3 h-3" /> Start
            </Button>
          )}
          {device.connectionState === 'streaming' && (
            <Button size="sm" variant="destructive" className="h-6 text-[10px] gap-1">
              <Square className="w-3 h-3" /> Stop
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-[10px] gap-1"
            onClick={() => { setShowImpedance(!showImpedance); onCheckImpedance(device.deviceId); }}
          >
            <ScanLine className="w-3 h-3" /> Impedance
          </Button>
        </div>

        {/* Impedance Results */}
        {showImpedance && device.impedance && (
          <div className="bg-slate-50 rounded p-2 border border-slate-100">
            <div className="text-[9px] text-slate-500 font-medium mb-1">Impedance (kΩ)</div>
            <div className="grid grid-cols-4 gap-2">
              {Object.entries(device.impedance).map(([ch, val]) => (
                <div key={ch} className="text-center">
                  <div className="text-[10px] text-slate-600">{ch}</div>
                  <div className={`font-mono font-bold text-sm ${val > 20 ? 'text-red-600' : val > 10 ? 'text-amber-600' : 'text-green-600'}`}>
                    {val.toFixed(1)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default memo(DevicePanelInner, (prev, next) => {
  const d1 = prev.device;
  const d2 = next.device;
  return (
    d1.deviceId === d2.deviceId &&
    d1.connectionState === d2.connectionState &&
    d1.battery === d2.battery &&
    d1.stats.packetsReceived === d2.stats.packetsReceived &&
    d1.stats.packetLossPercent === d2.stats.packetLossPercent &&
    d1.bandpower?.theta === d2.bandpower?.theta &&
    d1.bandpower?.alpha === d2.bandpower?.alpha &&
    d1.bandpower?.beta === d2.bandpower?.beta &&
    d1.bandpower?.gamma === d2.bandpower?.gamma &&
    d1.impedance === d2.impedance &&
    Object.keys(d1.eegBuffers).length === Object.keys(d2.eegBuffers).length
  );
});
