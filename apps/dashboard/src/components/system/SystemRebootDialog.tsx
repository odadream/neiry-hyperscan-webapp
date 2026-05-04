import { memo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useRebootStore } from '@/stores/rebootStore';

export const SystemRebootDialog = memo(function SystemRebootDialog() {
  const open = useRebootStore((s) => s.modalOpen);
  const log = useRebootStore((s) => s.log);
  const done = useRebootStore((s) => s.done);
  const ok = useRebootStore((s) => s.ok);
  const lastStep = useRebootStore((s) => s.lastStep);
  const total = useRebootStore((s) => s.totalSteps);
  const setOpen = useRebootStore((s) => s.setModalOpen);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) useRebootStore.getState().clearLog();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-sm">System reboot</DialogTitle>
          <DialogDescription className="text-xs">
            DSP stop → CLI disconnect → ESP32 DTR pulse → wait → BLE rescan
          </DialogDescription>
        </DialogHeader>
        <div className="text-[11px] font-mono bg-slate-950 text-slate-100 rounded-md p-2 max-h-48 overflow-y-auto space-y-0.5">
          {log.length === 0 ? <div className="text-slate-500">Waiting for steps…</div> : null}
          {log.map((line, i) => (
            <div key={`${i}-${line}`}>{line}</div>
          ))}
        </div>
        <div className="text-[11px] text-slate-600">
          Step {lastStep}/{total} {done ? (ok ? '· complete' : '· finished with errors') : '· in progress…'}
        </div>
        <DialogFooter>
          <Button
            size="sm"
            variant="secondary"
            disabled={!done}
            onClick={() => {
              setOpen(false);
              useRebootStore.getState().clearLog();
            }}
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});
