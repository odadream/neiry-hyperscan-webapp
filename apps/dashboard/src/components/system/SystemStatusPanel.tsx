// G-D D-1: bottom-right system status block. Aggregates DSP / Gateway / ESP
// fleet health into a single dense pane (right of the SyncGraph).

import { useEffect, useState, useMemo } from 'react';
import {
  Activity,
  HeartPulse,
  Radio,
  Server,
  Cable,
  AlertTriangle,
  Play,
  Square,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AudioInputMeters } from '@/components/system/AudioInputMeters';
import { useSystemStore } from '@/stores/systemStore';
import { useHealthStore } from '@/stores/healthStore';
import { useDeviceStore } from '@/stores/deviceStore';
import { useCommandStore } from '@/stores/commandStore';
import { DEVICE_REGISTRY } from '@/lib/deviceRegistry';
import type { DispatchCommandFn } from '@/hooks/useGateway';

interface Props {
  connected: boolean;
  dispatchCommand: DispatchCommandFn;
}

function fmtMs(value: number | null | undefined): string {
  if (value == null) return '—';
  if (value < 0) return '—';
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function fmtUptime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function SystemStatusPanel({ connected, dispatchCommand }: Props) {
  const devices = useDeviceStore((s) => s.devices);
  const modules = useSystemStore((s) => s.modules);
  const ports = useSystemStore((s) => s.ports);
  const adapters = useSystemStore((s) => s.adapters);
  const lastUpdate = useSystemStore((s) => s.lastUpdate);
  const health = useHealthStore((s) => s.health);

  const espNodes = useMemo(() => health?.espNodes ?? [], [health?.espNodes]);
  const fps = health?.fps;
  const ws = health?.ws;
  const qos = health?.qos;
  const mode = health?.mode ?? 'normal';
  const degraded = health?.degradation?.active ?? false;
  const osc = health?.osc;

  // RC4: top-of-panel cue so operators see whether the ESP fleet is live before
  // reaching the (long) ESP Fleet section. Names mirror docs/ops runbooks
  // (`espNodes`, `silenceMs`) so the dashboard string and the runbook agree.
  const fleetSummary = useMemo<{
    label: string;
    tone: 'live' | 'idle' | 'degraded';
    title: string;
  }>(() => {
    if (espNodes.length === 0) {
      return {
        label: 'ESP fleet: idle',
        tone: 'idle',
        title:
          'gateway.health.v1.espNodes is empty. Either the orchestrator is not running, or it has not yet reported /health.',
      };
    }
    const healthyCount = espNodes.filter((n) => n.healthy).length;
    const stale = espNodes.some(
      (n) => typeof n.silenceMs === 'number' && n.silenceMs > 4000,
    );
    if (healthyCount === 0) {
      return {
        label: `ESP fleet: 0/${espNodes.length} healthy${stale ? ' (silence>4s)' : ''}`,
        tone: 'degraded',
        title:
          'No ESP node reports healthy. Check orchestrator window / bridge logs (var/logs/esp32-bridge/*).',
      };
    }
    return {
      label: `ESP fleet: ${healthyCount}/${espNodes.length} healthy`,
      tone: 'live',
      title: 'gateway.health.v1.espNodes — at least one bridge is reporting healthy.',
    };
  }, [espNodes]);
  const fleetToneClass =
    fleetSummary.tone === 'live'
      ? 'text-emerald-600'
      : fleetSummary.tone === 'degraded'
        ? 'text-red-500'
        : 'text-slate-500';

  const pendingById = useCommandStore((s) => s.pendingById);
  const lastError = useCommandStore((s) => s.lastError);

  const fleetStartPending = useMemo(
    () =>
      Object.values(pendingById).some((p) => p.scope === 'fleet' && p.action === 'fleet.start'),
    [pendingById],
  );
  const fleetStopPending = useMemo(
    () =>
      Object.values(pendingById).some((p) => p.scope === 'fleet' && p.action === 'fleet.stop'),
    [pendingById],
  );

  const labelsByModule = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const d of devices.values()) {
      if (!d.moduleId) continue;
      const entry = DEVICE_REGISTRY.find((e) => e.mac.toLowerCase() === d.deviceId.toLowerCase());
      const label = entry?.label ?? d.macShort;
      const arr = map.get(d.moduleId) ?? [];
      arr.push(label);
      map.set(d.moduleId, arr);
    }
    const out = new Map<string, string>();
    for (const [mid, labs] of map) {
      out.set(
        mid,
        [...new Set(labs)].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).join(', '),
      );
    }
    return out;
  }, [devices]);

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (lastUpdate <= 0) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [lastUpdate]);
  const staleAgeMs = lastUpdate > 0 ? nowTick - lastUpdate : 0;
  const showStatusStale = lastUpdate > 0 && staleAgeMs > 15000;
  const staleSecRounded = Math.round(staleAgeMs / 1000);

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3 h-full overflow-auto">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          <Server className="w-3.5 h-3.5" />
          System Status
        </h3>
        <div className="flex items-center gap-2">
          <span
            className={`text-[10px] font-mono ${fleetToneClass}`}
            title={fleetSummary.title}
          >
            {fleetSummary.label}
          </span>
          <span
            className={`text-[10px] font-mono ${connected ? 'text-emerald-600' : 'text-red-500'}`}
          >
            {connected ? 'gateway live' : 'gateway offline'}
          </span>
        </div>
      </div>

      <Section title="Modules" icon={<Activity className="w-3 h-3" />}>
        {Object.keys(modules).length === 0 ? (
          <Empty text="awaiting system.status" />
        ) : (
          <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[10px]">
            {Object.entries(modules).map(([name, ok]) => (
              <div key={name} className="flex items-center justify-between gap-1">
                <span className="text-slate-600 truncate">{name}</span>
                <span
                  className={`font-mono ${ok ? 'text-emerald-600' : 'text-red-500'}`}
                >
                  {ok ? 'up' : 'down'}
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="Ports" icon={<Cable className="w-3 h-3" />}>
        <div className="grid grid-cols-2 gap-y-0.5 gap-x-2 text-[10px] font-mono text-slate-600">
          {Object.entries(ports).map(([name, port]) => (
            <div key={name} className="flex items-center justify-between">
              <span className="text-slate-500">{name}</span>
              <span className="text-slate-800">{port}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Adapters" icon={<Radio className="w-3 h-3" />}>
        {adapters.length === 0 ? (
          <Empty text="no adapters reported" />
        ) : (
          <div className="space-y-0.5">
            {adapters.map((a) => (
              <div key={a.name} className="flex items-center justify-between text-[10px]">
                <span className="text-slate-600 truncate">{a.name}</span>
                <span
                  className={`font-mono ${
                    a.status === 'ok'
                      ? 'text-emerald-600'
                      : a.status === 'busy'
                        ? 'text-amber-600'
                        : a.status === 'error'
                          ? 'text-red-500'
                          : 'text-slate-400'
                  }`}
                >
                  {a.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section title="ESP Fleet" icon={<Cable className="w-3 h-3" />}>
        <p className="text-[9px] text-slate-500 mb-1.5 leading-snug">
          Health columns: <span className="font-mono text-slate-600">ok</span>/<span className="font-mono text-slate-600">down</span> = bridge{' '}
          <span className="font-mono">healthy</span> in <span className="font-mono">gateway.health.v1</span>; time = silence since last ingress (
          <span className="font-mono">silenceMs</span>).
        </p>
        <div className="flex flex-wrap gap-1 mb-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-[10px] gap-1"
            disabled={!connected || fleetStartPending}
            onClick={() => dispatchCommand('fleet', 'fleet.start')}
            title="Spawn esp32-multi-bridge-orchestrator (same profile as launcher)"
          >
            {fleetStartPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
            Start fleet
          </Button>
          <Button
            size="sm"
            variant="destructive"
            className="h-6 text-[10px] gap-1"
            disabled={!connected || fleetStopPending}
            onClick={() => dispatchCommand('fleet', 'fleet.stop')}
            title="POST fleet control /shutdown"
          >
            {fleetStopPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Square className="w-3 h-3" />}
            Stop fleet
          </Button>
        </div>
        {lastError && lastError.includes('fleet') && (
          <div className="text-[10px] text-amber-700 mb-1 truncate" title={lastError}>
            {lastError}
          </div>
        )}
        {espNodes.length === 0 ? (
          <Empty text="no esp nodes (gateway.health.v1 idle)" />
        ) : (
          <div className="space-y-1.5">
            {espNodes.map((n) => {
              const onEdge = labelsByModule.get(n.id) ?? '—';
              const ctrl = n.controlPort != null ? `:${n.controlPort}` : '';
              const rebooting = Object.values(pendingById).some(
                (p) =>
                  p.scope === 'fleet' &&
                  p.action === 'fleet.reboot_module' &&
                  p.deviceId === n.id,
              );
              return (
                <div
                  key={n.id}
                  className="rounded border border-slate-100 bg-slate-50/80 px-1.5 py-1 space-y-1"
                >
                  <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                    <span className="text-slate-700 font-semibold">{n.id}</span>
                    <span className="text-slate-500 truncate" title="control HTTP">
                      {ctrl || '—'}
                    </span>
                    <span className={n.healthy ? 'text-emerald-600' : 'text-red-500'}>
                      {n.healthy ? 'ok' : 'down'}
                    </span>
                    <span className="text-slate-500" title="silence">
                      {fmtMs(n.silenceMs)}
                    </span>
                    <span className="text-slate-500" title="conn / discovered">
                      {n.connected ?? '?'}/{n.discovered ?? '?'}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-5 px-1.5 text-[9px]"
                      disabled={!connected || rebooting}
                      onClick={() =>
                        dispatchCommand('fleet', 'fleet.reboot_module', {
                          params: { moduleId: n.id },
                        })
                      }
                      title="POST bridge control /reboot"
                    >
                      {rebooting ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Reboot'}
                    </Button>
                  </div>
                  <div className="text-[9px] text-slate-500">
                    Devices on this edge: <span className="font-mono text-slate-700">{onEdge}</span>
                  </div>
                  <div className="text-[9px] text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5 font-mono">
                    <span title="Firmware app version from bridge.ready">
                      fw:{' '}
                      <span className="text-slate-700">{n.firmwareVersion ?? '—'}</span>
                    </span>
                    <span title="Serial bridge saw bridge.ready">
                      serial:{' '}
                      <span
                        className={
                          n.bridgeReady === true
                            ? 'text-emerald-600'
                            : n.bridgeReady === false
                              ? 'text-amber-600'
                              : 'text-slate-400'
                        }
                      >
                        {n.bridgeReady === true ? 'ok' : n.bridgeReady === false ? 'wait' : '—'}
                      </span>
                    </span>
                    <span title="Edge registry label from MAC">
                      reg: <span className="text-slate-700">{n.edgeRegistryLabel ?? '—'}</span>
                    </span>
                    {n.edgeMismatch ? (
                      <span className="text-red-600 font-semibold" title="registry vs ESP32_MODULE_ID">
                        USB?
                      </span>
                    ) : null}
                    <span title="EEG packets (bridge HealthMonitor)">
                      pkts: <span className="text-slate-700">{n.packets ?? '—'}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <Section title="OSC ingress" icon={<Radio className="w-3 h-3" />}>
        {!health ? (
          <Empty text="awaiting gateway.health.v1" />
        ) : !osc ? (
          <Empty text="no osc block (upgrade gateway)" />
        ) : (
          <div className="space-y-0.5 text-[10px] font-mono text-slate-700">
            <Row label="listen">
              <span>127.0.0.1:{osc.listenPort}</span>
            </Row>
            <Row label="silence">
              <span
                className={
                  osc.silenceMs != null && osc.silenceMs > 5000 ? 'text-amber-600' : 'text-slate-800'
                }
              >
                {fmtMs(osc.silenceMs)}
              </span>
            </Row>
            <Row label="datagrams">
              <span title="UDP datagrams received since Gateway start">{osc.datagrams}</span>
            </Row>
          </div>
        )}
      </Section>

      <Section title="Audio Inputs" icon={<Activity className="w-3 h-3" />}>
        <AudioInputMeters />
      </Section>

      <Section title="Gateway Health" icon={<HeartPulse className="w-3 h-3" />}>
        {!health ? (
          <Empty text="awaiting gateway.health.v1" />
        ) : (
          <div className="space-y-0.5 text-[10px] font-mono">
            <Row label="mode">
              <span
                className={`${mode === 'degraded' ? 'text-amber-600' : 'text-emerald-600'}`}
              >
                {mode}
                {degraded ? ' (auto)' : ''}
              </span>
            </Row>
            <Row label="fps">
              <span>
                {fps?.actual.toFixed(1)}/{fps?.target} · jit {fps?.jitterMs.toFixed(1)} ms
              </span>
            </Row>
            <Row label="uptime">
              <span>{fmtUptime(health.uptimeMs)}</span>
            </Row>
            <Row label="ws">
              <span>
                {ws?.clientCount} cli · {Math.round((ws?.maxBufferedBytes ?? 0) / 1024)} KiB · q1{' '}
                {ws?.queuedP1} q2 {ws?.queuedP2}
              </span>
            </Row>
            <Row label="qos drops">
              <span
                className={`${qos && (qos.p0Dropped || qos.p2Dropped > 5) ? 'text-red-500' : ''}`}
              >
                p0 {qos?.p0Dropped} · p2 {qos?.p2Dropped} · coal {qos?.p1Coalesced}
              </span>
            </Row>
          </div>
        )}
      </Section>

      {showStatusStale && (
        <div className="mt-2 flex items-center gap-1 text-[10px] text-amber-600">
          <AlertTriangle className="w-3 h-3" />
          system.status stale ({staleSecRounded}s)
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-2.5">
      <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1">
        {icon}
        {title}
      </div>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-1">
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-800">{children}</span>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="text-[10px] text-slate-400 italic">{text}</div>;
}
