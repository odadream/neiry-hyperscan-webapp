import { useCallback, useEffect, useRef, useState } from 'react';
import { MonitorUp, Square, Play, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface SourceState {
  active: boolean;
  level: number;
  error: string | null;
}

interface RuntimeRefs {
  stream: MediaStream | null;
  ctx: AudioContext | null;
  analyser: AnalyserNode | null;
  rafId: number | null;
}

const INITIAL_STATE: SourceState = {
  active: false,
  level: 0,
  error: null,
};

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function AudioInputMeters() {
  const [system, setSystem] = useState<SourceState>(INITIAL_STATE);

  const systemRef = useRef<RuntimeRefs>({
    stream: null,
    ctx: null,
    analyser: null,
    rafId: null,
  });

  const setSystemState = useCallback((next: Partial<SourceState>) => {
    setSystem((prev) => ({ ...prev, ...next }));
  }, []);

  const stopSource = useCallback(
    () => {
      const refs = systemRef.current;
      if (refs.rafId != null) {
        cancelAnimationFrame(refs.rafId);
        refs.rafId = null;
      }
      refs.analyser = null;
      if (refs.ctx) {
        void refs.ctx.close();
        refs.ctx = null;
      }
      if (refs.stream) {
        for (const t of refs.stream.getTracks()) t.stop();
        refs.stream = null;
      }
      setSystemState({ active: false, level: 0 });
    },
    [setSystemState],
  );

  const startSource = useCallback(
    async () => {
      stopSource();
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });

        if (stream.getAudioTracks().length === 0) {
          for (const t of stream.getTracks()) t.stop();
          throw new Error('No audio track in selected source');
        }

        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.8;

        const source = ctx.createMediaStreamSource(stream);
        source.connect(analyser);

        const refs = systemRef.current;
        refs.stream = stream;
        refs.ctx = ctx;
        refs.analyser = analyser;

        setSystemState({ active: true, error: null, level: 0 });

        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const centered = (data[i] - 128) / 128;
            sum += centered * centered;
          }
          const rms = Math.sqrt(sum / data.length);
          const boosted = clamp01(rms * 3.5);
          setSystemState({ level: boosted });
          refs.rafId = requestAnimationFrame(tick);
        };
        refs.rafId = requestAnimationFrame(tick);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setSystemState({ active: false, level: 0, error: message });
      }
    },
    [setSystemState, stopSource],
  );

  useEffect(() => {
    return () => {
      stopSource();
    };
  }, [stopSource]);

  return (
    <div className="space-y-1.5">
      <MeterRow
        icon={<MonitorUp className="w-3 h-3" />}
        label="System audio"
        state={system}
        onStart={() => void startSource()}
        onStop={() => stopSource()}
      />
      <p className="text-[9px] text-slate-500 leading-snug">
        System audio capture uses screen-share audio from the browser picker (OS/browser dependent).
      </p>
    </div>
  );
}

function MeterRow({
  icon,
  label,
  state,
  onStart,
  onStop,
}: {
  icon: React.ReactNode;
  label: string;
  state: SourceState;
  onStart: () => void;
  onStop: () => void;
}) {
  const levelPct = Math.round(clamp01(state.level) * 100);
  return (
    <div className="rounded border border-slate-100 bg-slate-50/80 px-1.5 py-1 space-y-1">
      <div className="flex items-center justify-between gap-2 text-[10px]">
        <div className="flex items-center gap-1 text-slate-700">
          {icon}
          <span>{label}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            className="h-5 px-1.5 text-[9px]"
            disabled={state.active}
            onClick={onStart}
          >
            <Play className="w-2.5 h-2.5 mr-0.5" />
            Start
          </Button>
          <Button
            size="sm"
            variant="destructive"
            className="h-5 px-1.5 text-[9px]"
            disabled={!state.active}
            onClick={onStop}
          >
            <Square className="w-2.5 h-2.5 mr-0.5" />
            Stop
          </Button>
        </div>
      </div>
      <div className="h-2 rounded bg-slate-200 overflow-hidden">
        <div
          className={`h-full transition-[width] duration-100 ${
            levelPct > 75 ? 'bg-red-500' : levelPct > 40 ? 'bg-amber-500' : 'bg-emerald-500'
          }`}
          style={{ width: `${levelPct}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[9px] font-mono">
        <span className={state.active ? 'text-emerald-600' : 'text-slate-500'}>
          {state.active ? 'capturing' : 'idle'}
        </span>
        <span className="text-slate-600">{levelPct}%</span>
      </div>
      {state.error && (
        <div className="text-[9px] text-amber-700 flex items-center gap-1" title={state.error}>
          <AlertTriangle className="w-2.5 h-2.5" />
          <span className="truncate">{state.error}</span>
        </div>
      )}
    </div>
  );
}
