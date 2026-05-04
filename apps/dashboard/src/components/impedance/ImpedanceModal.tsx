import { memo } from 'react';
import type { DeviceUIState } from '@/lib/protocol';
import { useDeviceStore } from '@/stores/deviceStore';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';


interface Props {
  device: DeviceUIState | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const impedanceColor = (val: number): string => {
  if (val <= 5) return 'text-green-600';
  if (val <= 10) return 'text-amber-600';
  if (val <= 20) return 'text-orange-600';
  return 'text-red-600';
};

const impedanceBg = (val: number): string => {
  if (val <= 5) return 'bg-green-500';
  if (val <= 10) return 'bg-amber-500';
  if (val <= 20) return 'bg-orange-500';
  return 'bg-red-500';
};

export const ImpedanceModal = memo(function ImpedanceModal({ device, open, onOpenChange }: Props) {
  const id = device?.deviceId;
  const live = useDeviceStore((s) => (id && open ? s.getDevice(id) : undefined));
  const effective = live ?? device;

  if (!effective) return null;

  const hasData = effective.impedance && Object.keys(effective.impedance).length > 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm">Impedance Check</DialogTitle>
          <DialogDescription className="text-xs">
            {effective.name} ({effective.serial}) — {hasData ? 'Results' : 'Measuring...'}
          </DialogDescription>
        </DialogHeader>

        {hasData ? (
          <div className="space-y-3">
            {Object.entries(effective.impedance!).map(([ch, val]) => {
              const pct = Math.min((val / 30) * 100, 100);
              return (
                <div key={ch} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">{ch}</span>
                    <span className={`font-mono font-bold ${impedanceColor(val)}`}>
                      {val.toFixed(1)} kΩ
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div className={`h-full ${impedanceBg(val)} rounded-full transition-all`} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[9px] text-slate-400">
                    {val <= 5 ? 'Excellent' : val <= 10 ? 'Good' : val <= 20 ? 'Fair' : 'Poor — reposition electrode'}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="py-8 text-center">
            <div className="animate-spin w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full mx-auto mb-3" />
            <p className="text-sm text-slate-500">Switching to impedance mode...</p>
            <p className="text-xs text-slate-400 mt-1">This will interrupt EEG streaming for ~3 seconds</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
});
