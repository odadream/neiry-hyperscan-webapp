// Global modal when any device reports calibration running / terminal state.

import { memo, useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useCalibrationStore } from '@/stores/calibrationStore';
import { DEVICE_REGISTRY } from '@/lib/deviceRegistry';

export const CalibrationPanel = memo(function CalibrationPanel() {
  const byDevice = useCalibrationStore((s) => s.byDevice);

  const active = useMemo(() => {
    const entries = Object.entries(byDevice);
    return entries.find(
      ([, v]) => v.state === 'running' || v.state === 'done' || v.state === 'failed',
    );
  }, [byDevice]);

  const [mac, snap] = active ?? [null, null];
  const open = snap != null && snap.state !== 'idle';

  const sessionKey = mac && snap ? `${mac}-${snap.ts}` : '';
  const [userClosed, setUserClosed] = useState(false);

  useEffect(() => {
    // New calibration session (or first open) should show the dialog again.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset local dismiss when session identity changes
    setUserClosed(false);
  }, [sessionKey]);

  if (!open || !snap) return null;

  const label = (() => {
    if (!mac) return '';
    const e = DEVICE_REGISTRY.find((d) => d.mac === mac);
    return e?.label ?? mac.slice(-5);
  })();

  const pct = Math.round(Math.min(1, Math.max(0, snap.progress)) * 100);

  return (
    <Dialog
      open={open && !userClosed}
      onOpenChange={(o) => {
        if (!o) setUserClosed(true);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-sm">Calibration · slot {label}</DialogTitle>
          <DialogDescription className="text-xs">
            {snap.state === 'running' && 'Collecting baseline (~30s). Keep the headset still.'}
            {snap.state === 'done' && 'Calibration finished. Baselines updated.'}
            {snap.state === 'failed' && (snap.message ?? 'Calibration failed.')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3 py-2 w-full">
          <div className="w-full space-y-1">
            <div className="flex justify-between text-[10px] text-slate-500">
              <span>Progress</span>
              <span>{pct}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-[width] duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
          {snap.state === 'done' && snap.baseline && (
            <div className="w-full text-[10px] font-mono text-slate-500 max-h-24 overflow-y-auto">
              {Object.entries(snap.baseline)
                .map(([ch, v]) => `${ch}: ${v.toFixed(2)}`)
                .join(' · ')}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
});
