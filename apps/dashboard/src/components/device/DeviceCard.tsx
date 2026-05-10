// G-D D-1: dense, registry-driven device card. Renders for every slot in the
// 12-card grid (including unfilled "tbd" slots, faded). Live data is merged
// from deviceStore by either label or MAC, depending on what the gateway emits
// as the device id.

import { memo } from 'react';
import {
  Battery,
  Wifi,
  Waves,
  Radio,
  RefreshCcw,
} from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useDeviceStore } from '@/stores/deviceStore';
import { useCalibrationStore } from '@/stores/calibrationStore';
import { useRecordingStore } from '@/stores/recordingStore';

import { FEATURES } from '@/lib/features';
import {
  type DeviceRegistryEntry,
  isPlaceholderSlot,
  macShort as macShortFmt,
} from '@/lib/deviceRegistry';
import type { DispatchCommandFn } from '@/hooks/useGateway';

interface Props {
  entry: DeviceRegistryEntry;
  dispatchCommand?: DispatchCommandFn;
  onCheckImpedance?: (deviceId: string) => void;
  onCalibrate?: (deviceId: string) => void;
  compact?: boolean;
}

const STATE_PILL: Record<string, { label: string; bg: string; text: string }> = {
  disconnected: { label: 'Disconnected', bg: 'bg-slate-100', text: 'text-slate-500' },
  connecting: { label: 'Connecting', bg: 'bg-amber-100', text: 'text-amber-700' },
  connected: { label: 'Connected', bg: 'bg-emerald-100', text: 'text-emerald-700' },
  streaming: { label: 'Streaming', bg: 'bg-blue-100', text: 'text-blue-700' },
};

const BAND_BAR: Record<string, string> = {
  theta: 'bg-amber-500',
  alpha: 'bg-blue-500',
  beta: 'bg-purple-500',
  gamma: 'bg-pink-500',
};

function DeviceCardInner({ entry }: Props) {
  const placeholder = isPlaceholderSlot(entry);

  const liveByLabel = useDeviceStore((s) => s.devices.get(entry.label));
  const liveByMac = useDeviceStore((s) => s.devices.get(entry.mac));
  const live = liveByLabel ?? liveByMac;

  const calibration = useCalibrationStore(
    (s) => s.byDevice[entry.mac] ?? s.byDevice[entry.label],
  );
  const recordingDevices = useRecordingStore((s) => s.devices);
  const recordingActive = useRecordingStore((s) => s.recording);

  const recId =
    recordingDevices.includes(entry.mac) || recordingDevices.includes(entry.label);
  const isRecording = recordingActive && recId;
  const calibrating = calibration?.state === 'running';

  const connectionState = live?.connectionState ?? 'disconnected';
  const pill = STATE_PILL[connectionState] ?? STATE_PILL.disconnected;
  const channelMode = live?.channelMode ?? 'monopolar';

  return (
    <Card
      className={`bg-white border-slate-200 shadow-sm transition-opacity ${placeholder && !live ? 'opacity-60' : ''}`}
    >
      <CardHeader className="pb-1.5 pt-2.5 px-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <span className="text-2xl font-extrabold text-slate-900 leading-none">
              {entry.label}
            </span>
            <span className="text-[10px] text-slate-500 font-mono truncate">
              S/N {placeholder ? '—' : entry.serial}
            </span>
            <span className="text-[10px] text-slate-400 font-mono">
              {macShortFmt(entry.mac)}
            </span>
            {live?.moduleId != null && live.moduleId.length > 0 && (
              <Badge
                variant="outline"
                className="text-[9px] h-4 px-1 font-mono border-slate-300 text-slate-600 shrink-0"
                title="ESP32 edge module"
              >
                {live.moduleId}
              </Badge>
            )}
          </div>
          <Badge className={`text-[10px] h-5 ${pill.bg} ${pill.text} border-0 shrink-0`}>
            {pill.label}
          </Badge>
        </div>
        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
          <div className="flex items-center gap-1.5">
            {live?.battery != null && (
              <span className="flex items-center gap-0.5">
                <Battery className={`w-3 h-3 ${live.battery > 20 ? 'text-emerald-600' : 'text-red-500'}`} />
                {Math.round(live.battery)}%
              </span>
            )}
            {live?.rssi != null && (
              <span className="flex items-center gap-0.5">
                <Wifi className="w-3 h-3" />
                {live.rssi} dBm
              </span>
            )}
            {FEATURES.bipolarMode && (
              <span className="flex items-center gap-0.5">
                <Waves className="w-3 h-3" />
                {channelMode === 'bipolar' ? 'BIP' : 'MON'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {isRecording && (
              <span className="flex items-center gap-0.5 text-red-600 font-medium">
                <Radio className="w-3 h-3 animate-pulse" />
                REC
              </span>
            )}
            {calibrating && (
              <span className="flex items-center gap-0.5 text-amber-600 font-medium">
                <RefreshCcw className="w-3 h-3 animate-spin" />
                CAL {Math.round((calibration?.progress ?? 0) * 100)}%
              </span>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="px-3 pb-2.5 space-y-1.5">
        {/* Bandpower mini-bars (compact). */}
        <div className="grid grid-cols-4 gap-1">
          {(['theta', 'alpha', 'beta', 'gamma'] as const).map((band) => {
            const v = live?.bandpower?.[band] ?? 0;
            const pct = Math.min(Math.max(v * 100, 2), 100);
            return (
              <div key={band} className="rounded bg-slate-50 border border-slate-100 p-0.5">
                <div className="flex items-center justify-between text-[8px]">
                  <span className="text-slate-500 uppercase tracking-wide">{band[0]}</span>
                  <span className="font-mono text-slate-700">{v.toFixed(2)}</span>
                </div>
                <div className="mt-0.5 h-1 bg-slate-200 rounded-full overflow-hidden">
                  <div className={`h-full ${BAND_BAR[band]}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

export default memo(DeviceCardInner);
