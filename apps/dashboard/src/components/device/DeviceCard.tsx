// G-D D-1: dense, registry-driven device card. Renders for every slot in the
// 12-card grid (including unfilled "tbd" slots, faded). Live data is merged
// from deviceStore by either label or MAC, depending on what the gateway emits
// as the device id.

import { memo } from 'react';
import {
  Battery,
  Wifi,
  Zap,
  Play,
  Square,
  CircleOff,
  ScanLine,
  Activity as ActivityIcon,
  Sparkles,
  RefreshCcw,
  Radio,
  Waves,
  Loader2,
} from 'lucide-react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useDeviceStore } from '@/stores/deviceStore';
import { useQualityStore } from '@/stores/qualityStore';
import { useCalibrationStore } from '@/stores/calibrationStore';
import { useRecordingStore } from '@/stores/recordingStore';
import { FEATURES } from '@/lib/features';
import {
  type DeviceRegistryEntry,
  isPlaceholderSlot,
  macShort as macShortFmt,
} from '@/lib/deviceRegistry';
import { ChannelQualityBars } from '@/components/quality/ChannelQualityBars';
import { ArtifactStrip } from '@/components/artifacts/ArtifactStrip';
import { useArtifactStore } from '@/stores/artifactStore';
import { useCommandStore } from '@/stores/commandStore';
import type { DispatchCommandFn } from '@/hooks/useGateway';

interface Props {
  entry: DeviceRegistryEntry;
  dispatchCommand: DispatchCommandFn;
  onCheckImpedance?: (deviceId: string) => void;
  onCalibrate?: (deviceId: string) => void;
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

function DeviceCardInner({ entry, dispatchCommand, onCheckImpedance, onCalibrate }: Props) {
  const placeholder = isPlaceholderSlot(entry);

  const liveByLabel = useDeviceStore((s) => s.devices.get(entry.label));
  const liveByMac = useDeviceStore((s) => s.devices.get(entry.mac));
  const live = liveByLabel ?? liveByMac;

  const pendingById = useCommandStore((s) => s.pendingById);

  const quality = useQualityStore((s) => s.byDevice[entry.mac] ?? s.byDevice[entry.label]);
  const calibration = useCalibrationStore(
    (s) => s.byDevice[entry.mac] ?? s.byDevice[entry.label],
  );
  const artifactEvents = useArtifactStore((s) => s.getEvents(entry.mac));
  const recordingDevices = useRecordingStore((s) => s.devices);
  const recordingActive = useRecordingStore((s) => s.recording);

  const recId =
    recordingDevices.includes(entry.mac) || recordingDevices.includes(entry.label);
  const isRecording = recordingActive && recId;

  const connectionState = live?.connectionState ?? 'disconnected';
  const pill = STATE_PILL[connectionState] ?? STATE_PILL.disconnected;
  const calibrating = calibration?.state === 'running';

  const deviceCmdId = entry.mac;

  function devicePending(action: string): boolean {
    return Object.values(pendingById).some(
      (p) => p.scope === 'device' && p.deviceId === deviceCmdId && p.action === action,
    );
  }

  function runDevice(action: string, params?: Record<string, unknown>): void {
    dispatchCommand('device', action, { deviceId: deviceCmdId, params });
  }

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

      <CardContent className="px-3 pb-3 space-y-2">
        {/* Channel quality bars (placeholder until D-5 ChannelQualityBars). */}
        {FEATURES.qualityUI && (
          <ChannelQualityBars
            channels={quality?.channels ?? {}}
            notOnHead={quality?.notOnHead ?? false}
          />
        )}

        {/* Bandpower mini-bars (compact). */}
        <div className="grid grid-cols-4 gap-1.5">
          {(['theta', 'alpha', 'beta', 'gamma'] as const).map((band) => {
            const v = live?.bandpower?.[band] ?? 0;
            const pct = Math.min(Math.max(v * 100, 2), 100);
            return (
              <div key={band} className="rounded bg-slate-50 border border-slate-100 p-1">
                <div className="flex items-center justify-between text-[9px]">
                  <span className="text-slate-500 uppercase tracking-wide">{band[0]}</span>
                  <span className="font-mono text-slate-700">{v.toFixed(2)}</span>
                </div>
                <div className="mt-0.5 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div className={`h-full ${BAND_BAR[band]}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        {/* Stats row (compact). */}
        {live && (
          <div className="grid grid-cols-3 gap-1.5 text-center">
            <Stat label="Pkts" value={live.stats.packetsReceived.toLocaleString()} />
            <Stat
              label="Loss"
              value={`${live.stats.packetLossPercent.toFixed(2)}%`}
              danger={live.stats.packetLossPercent > 1}
            />
            <Stat label="Rate" value={`${live.stats.effectiveSampleRate.toFixed(0)} Hz`} />
          </div>
        )}

        {/* Controls. */}
        <div className="flex flex-wrap gap-1">
          {connectionState === 'disconnected' && (
            <Button
              size="sm"
              className="h-6 text-[10px] gap-1"
              onClick={() => runDevice('connect')}
              disabled={placeholder || devicePending('connect')}
            >
              {devicePending('connect') ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Zap className="w-3 h-3" />
              )}{' '}
              Connect
            </Button>
          )}
          {(connectionState === 'connected' || connectionState === 'streaming') && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] gap-1"
              onClick={() => runDevice('disconnect')}
              disabled={devicePending('disconnect')}
            >
              {devicePending('disconnect') ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <CircleOff className="w-3 h-3" />
              )}{' '}
              Disconnect
            </Button>
          )}
          {connectionState === 'connected' && (
            <Button
              size="sm"
              className="h-6 text-[10px] gap-1 bg-green-600 hover:bg-green-700"
              onClick={() => runDevice('start')}
              disabled={devicePending('start')}
            >
              {devicePending('start') ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3" />
              )}{' '}
              Start
            </Button>
          )}
          {connectionState === 'streaming' && (
            <Button
              size="sm"
              variant="destructive"
              className="h-6 text-[10px] gap-1"
              onClick={() => runDevice('stop')}
              disabled={devicePending('stop')}
            >
              {devicePending('stop') ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Square className="w-3 h-3" />
              )}{' '}
              Stop
            </Button>
          )}
          {FEATURES.calibrationPanel && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] gap-1"
              onClick={() => onCalibrate?.(deviceCmdId)}
              disabled={placeholder || connectionState === 'disconnected'}
              title="Run 30s baseline calibration"
            >
              <Sparkles className="w-3 h-3" /> Calibrate
            </Button>
          )}
          {FEATURES.impedanceUI && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] gap-1"
              onClick={() => onCheckImpedance?.(deviceCmdId)}
              disabled={placeholder || connectionState === 'disconnected'}
              title="Validate impedance"
            >
              <ScanLine className="w-3 h-3" /> Validate
            </Button>
          )}
          {FEATURES.bipolarMode && (
            <Button
              size="sm"
              variant="outline"
              className="h-6 text-[10px] gap-1"
              onClick={() =>
                runDevice('bipolar.toggle', {
                  enabled: channelMode !== 'bipolar',
                })
              }
              disabled={
                placeholder || connectionState === 'disconnected' || devicePending('bipolar.toggle')
              }
              title="Toggle monopolar / bipolar derivation"
            >
              {devicePending('bipolar.toggle') ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <ActivityIcon className="w-3 h-3" />
              )}
              {channelMode === 'bipolar' ? 'BIP' : 'MON'}
            </Button>
          )}
        </div>

        {FEATURES.artifactDetection && (
          <ArtifactStrip events={artifactEvents} />
        )}
      </CardContent>
    </Card>
  );
}

function Stat({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="rounded bg-slate-50 border border-slate-100 px-1.5 py-1">
      <div className="text-[9px] text-slate-500">{label}</div>
      <div
        className={`font-mono font-semibold text-[11px] ${danger ? 'text-red-600' : 'text-slate-900'}`}
      >
        {value}
      </div>
    </div>
  );
}

export default memo(DeviceCardInner);
