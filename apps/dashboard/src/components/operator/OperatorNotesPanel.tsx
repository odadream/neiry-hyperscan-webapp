// Operator notes → ui.event.v1 (Gateway CycleRecorder → ui.jsonl).

import { useState, useCallback, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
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

const LED_OPTS = [
  { id: 'led-solid-green', label: 'LED solid green' },
  { id: 'led-blink', label: 'LED blink' },
  { id: 'led-off', label: 'LED off' },
] as const;

interface Props {
  emitUiEvent: (kind: UIEventKind, step: string | undefined, data?: Record<string, unknown>) => void;
  connected: boolean;
}

export function OperatorNotesPanel({ emitUiEvent, connected }: Props) {
  const [step, setStep] = useState<string>('A5');
  const [text, setText] = useState('');
  const [tags, setTags] = useState<Record<string, boolean>>({});

  const headsetIds = useMemo(() => Array.from({ length: 7 }, (_, i) => String(i + 1)), []);
  const espIds = useMemo(() => ['E1', 'E2', 'E3'], []);

  const toggleTag = useCallback((id: string, checked: boolean): void => {
    setTags((prev) => ({ ...prev, [id]: checked }));
  }, []);

  const submit = useCallback((): void => {
    const tagList = Object.entries(tags)
      .filter(([, v]) => v)
      .map(([k]) => k);
    emitUiEvent('operator.note', step, {
      text: text.trim(),
      tags: tagList,
      severity: 'info',
      source: 'OperatorNotesPanel',
    });
    setText('');
  }, [emitUiEvent, step, text, tags]);

  return (
    <div className="flex-1 min-w-[280px] rounded-md border border-amber-200 bg-amber-50/40 px-3 py-2 space-y-2 text-xs">
      <div className="font-semibold text-amber-900">Operator note</div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-0.5">
          <Label className="text-[10px] text-slate-600">Step</Label>
          <Select value={step} onValueChange={setStep}>
            <SelectTrigger className="h-7 w-[88px] text-[11px] bg-white">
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
        </div>
        <Button
          type="button"
          size="sm"
          className="h-7 text-[11px]"
          disabled={!connected || !text.trim()}
          onClick={submit}
        >
          Log note
        </Button>
      </div>
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Observed LED / headset / ESP behaviour…"
        className="min-h-[52px] text-[11px] bg-white"
      />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1">
        {LED_OPTS.map((o) => (
          <label key={o.id} className="flex items-center gap-1.5 cursor-pointer">
            <Checkbox
              checked={!!tags[o.id]}
              onCheckedChange={(c) => toggleTag(o.id, !!c)}
            />
            <span className="text-[10px] text-slate-700">{o.label}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="text-[10px] text-slate-500 w-full">Headset</span>
        {headsetIds.map((id) => (
          <label key={id} className="flex items-center gap-1 cursor-pointer">
            <Checkbox
              checked={!!tags[`headset-${id}`]}
              onCheckedChange={(c) => toggleTag(`headset-${id}`, !!c)}
            />
            <span className="text-[10px] font-mono">{id}</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <span className="text-[10px] text-slate-500 w-full">ESP</span>
        {espIds.map((id) => (
          <label key={id} className="flex items-center gap-1 cursor-pointer">
            <Checkbox
              checked={!!tags[`esp-${id}`]}
              onCheckedChange={(c) => toggleTag(`esp-${id}`, !!c)}
            />
            <span className="text-[10px] font-mono">{id}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
