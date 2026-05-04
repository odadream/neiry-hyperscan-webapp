// G-D D-1: bottom-right system status block. Aggregates DSP / Gateway / ESP
// fleet health into a single dense pane (right of the SyncGraph).

import { useEffect, useState } from 'react';
import { Activity, HeartPulse, Radio, Server, Cable, AlertTriangle } from 'lucide-react';
import { useSystemStore } from '@/stores/systemStore';
import { useHealthStore } from '@/stores/healthStore';

interface Props {
  connected: boolean;
}

function fmtMs(value: number | null | undefined): string {
  if (value == null) return '—';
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

export function SystemStatusPanel({ connected }: Props) {
  const modules = useSystemStore((s) => s.modules);
  const ports = useSystemStore((s) => s.ports);
  const adapters = useSystemStore((s) => s.adapters);
  const lastUpdate = useSystemStore((s) => s.lastUpdate);
  const health = useHealthStore((s) => s.health);

  const espNodes = health?.espNodes ?? [];
  const fps = health?.fps;
  const ws = health?.ws;
  const qos = health?.qos;
  const mode = health?.mode ?? 'normal';
  const degraded = health?.degradation?.active ?? false;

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
        <span
          className={`text-[10px] font-mono ${connected ? 'text-emerald-600' : 'text-red-500'}`}
        >
          {connected ? 'gateway live' : 'gateway offline'}
        </span>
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
        {espNodes.length === 0 ? (
          <Empty text="no esp nodes (gateway.health.v1 idle)" />
        ) : (
          <div className="space-y-0.5">
            {espNodes.map((n) => (
              <div key={n.id} className="grid grid-cols-4 gap-1 text-[10px] font-mono">
                <span className="text-slate-600 truncate">{n.id}</span>
                <span className={n.healthy ? 'text-emerald-600' : 'text-red-500'}>
                  {n.healthy ? 'ok' : 'down'}
                </span>
                <span className="text-slate-500" title="silenceMs">
                  {fmtMs(n.silenceMs)}
                </span>
                <span className="text-slate-500" title="conn / discovered">
                  {n.connected ?? '?'}/{n.discovered ?? '?'}
                </span>
              </div>
            ))}
          </div>
        )}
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
