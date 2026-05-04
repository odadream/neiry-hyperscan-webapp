// Marks the current cold-start / shutdown step for cycle logs (ui.event.v1).

import { useState, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { UIEventKind } from '@/lib/protocol';

const STEPS = [
  ...Array.from({ length: 8 }, (_, i) => `A${i + 1}`),
  ...Array.from({ length: 10 }, (_, i) => `B${i + 1}`),
  'misc',
] as const;

interface Props {
  emitUiEvent: (kind: UIEventKind, step: string | undefined, data?: Record<string, unknown>) => void;
  connected: boolean;
}

type Hint = { message: string; error: boolean };

export function StepPicker({ emitUiEvent, connected }: Props) {
  const [step, setStep] = useState<string>('A1');
  const [hint, setHint] = useState<Hint | null>(null);

  const mark = useCallback((): void => {
    if (!connected) {
      setHint({ message: 'Gateway disconnected — step not sent.', error: true });
      window.setTimeout(() => setHint(null), 4000);
      return;
    }
    emitUiEvent('step.enter', step, { via: 'StepPicker' });
    setHint({ message: `Step ${step} sent (ui.event.v1 → cycle log).`, error: false });
    window.setTimeout(() => setHint(null), 3500);
  }, [emitUiEvent, step, connected]);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs">
      <span className="text-slate-600 font-medium">Step</span>
      <Select value={step} onValueChange={setStep}>
        <SelectTrigger className="h-7 w-[88px] text-[11px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STEPS.map((s) => (
            <SelectItem key={s} value={s} className="text-xs">
              {s}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 text-[11px]"
        disabled={!connected}
        onClick={mark}
        title="Emit ui.event.v1 step.enter (written to cycle ui.jsonl on Gateway)"
      >
        Mark step
      </Button>
      {hint ? (
        <span
          className={`text-[10px] max-w-[220px] ${hint.error ? 'text-amber-700' : 'text-emerald-700'}`}
        >
          {hint.message}
        </span>
      ) : null}
    </div>
  );
}
