import { memo } from 'react';

import type { QualityLevel } from '@/stores/qualityStore';

const LEVEL_H: Record<QualityLevel, string> = {
  good: 'h-[85%] bg-emerald-500',
  fair: 'h-[55%] bg-amber-400',
  bad: 'h-[30%] bg-red-500',
};

const CHS = ['O1', 'T3', 'T4', 'O2'] as const;

interface Props {
  channels: Partial<Record<string, QualityLevel>>;
  notOnHead: boolean;
}

export const ChannelQualityBars = memo(function ChannelQualityBars({
  channels,
  notOnHead,
}: Props) {
  return (
    <div className="relative rounded-md border border-slate-100 bg-slate-50/80 px-1.5 py-1">
      {notOnHead && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-md bg-slate-900/40 backdrop-blur-[1px]">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-white">
            Not on head
          </span>
        </div>
      )}
      <div className="grid grid-cols-4 gap-1">
        {CHS.map((ch) => {
          const q = channels[ch];
          const bar = q ? LEVEL_H[q] : 'h-[20%] bg-slate-200';
          return (
            <div key={ch} className="flex flex-col items-center gap-0.5">
              <span className="text-[9px] font-medium text-slate-500">{ch}</span>
              <div className="flex h-14 w-full items-end justify-center rounded bg-white border border-slate-100 px-0.5 pb-0.5">
                <div className={`w-[70%] rounded-sm transition-all ${bar}`} title={q ?? 'n/a'} />
              </div>
              <span className="text-[8px] font-mono uppercase text-slate-400">{q ?? '—'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
