import { useState, useCallback, Suspense, lazy } from 'react';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { TopBar } from '@/components/layout/TopBar';
import { Sidebar } from '@/components/layout/Sidebar';
import { GlobalControlsBar } from '@/components/controls/GlobalControlsBar';
import { BottomCommandBar } from '@/components/controls/BottomCommandBar';
import DeviceCard from '@/components/device/DeviceCard';
import DevicePanel from '@/components/device/DevicePanel';
import { SystemStatusPanel } from '@/components/system/SystemStatusPanel';
import { SystemRebootDialog } from '@/components/system/SystemRebootDialog';
import { SyncHeatmap } from '@/components/charts/SyncHeatmap';
import { RecordingPanel } from '@/components/recording/RecordingPanel';
import { CalibrationPanel } from '@/components/calibration/CalibrationPanel';

// Lazy-loaded so the ~570 KB Cytoscape bundle only ships when the flag is on.
const SyncGraph = lazy(() =>
  import('@/components/charts/SyncGraph').then((m) => ({ default: m.SyncGraph })),
);
import { BandpowerBars } from '@/components/charts/BandpowerBars';
import { ImpedanceModal } from '@/components/impedance/ImpedanceModal';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Activity, Bluetooth } from 'lucide-react';
import { useDeviceStore } from '@/stores/deviceStore';
import { useGateway } from '@/hooks/useGateway';
import { StepPicker } from '@/components/operator/StepPicker';
import { OperatorNotesPanel } from '@/components/operator/OperatorNotesPanel';
import { FEATURES } from '@/lib/features';
import { DEVICE_REGISTRY, type DeviceRegistryEntry } from '@/lib/deviceRegistry';
import type { DeviceUIState } from '@/lib/protocol';
import { useRebootStore } from '@/stores/rebootStore';

function deviceStubFromRegistry(entry: DeviceRegistryEntry): DeviceUIState {
  const clean = entry.mac.replace(/:/g, '').toLowerCase();
  return {
    deviceId: entry.mac,
    serial: entry.serial,
    macShort: clean.length >= 4 ? `${clean.slice(-4, -2)}:${clean.slice(-2)}` : clean,
    name: `Headband ${entry.label}`,
    color: entry.label,
    status: 'active',
    connectionState: 'disconnected',
    rssi: null,
    battery: null,
    eegBuffers: {},
    stats: { packetsReceived: 0, packetsLost: 0, packetLossPercent: 0, effectiveSampleRate: 0 },
    impedance: null,
    bandpower: null,
    channelMode: 'monopolar',
  };
}

export default function App() {
  const { connected, send, emitUiEvent, dispatchCommand } = useGateway();
  const deviceIds = useDeviceStore((s) => s.deviceIds);

  const [impedanceDevice, setImpedanceDevice] = useState<DeviceUIState | null>(null);
  const [impedanceOpen, setImpedanceOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [rebootConfirmOpen, setRebootConfirmOpen] = useState(false);

  const handleCheckImpedance = useCallback((deviceId: string) => {
    const live = useDeviceStore.getState().getDevice(deviceId);
    const entry = DEVICE_REGISTRY.find(
      (e) => e.mac.toLowerCase() === deviceId.toLowerCase() || e.label === deviceId,
    );
    const dev = live ?? (entry ? deviceStubFromRegistry(entry) : null);
    if (!dev) return;
    setImpedanceDevice(dev);
    setImpedanceOpen(true);
  }, []);

  const handleCalibrate = useCallback(
    (deviceId: string) => {
      dispatchCommand('calibration', 'start', { deviceId });
    },
    [dispatchCommand],
  );

  const runSystemRebootCommand = useCallback(() => {
    if (!FEATURES.systemReboot) return;
    useRebootStore.getState().clearLog();
    useRebootStore.getState().setModalOpen(true);
    send({
      type: 'command',
      scope: 'system',
      action: 'reboot',
      id: `reboot-${Date.now()}`,
    });
  }, [send]);

  if (FEATURES.dashboardV3) {
    if (FEATURES.compactDashboard) {
      return (
        <AppShell>
          <TopBar
            connected={connected}
            onOpenSidebar={() => setDrawerOpen(true)}
            onRebootRequested={() => setRebootConfirmOpen(true)}
          />
          <main className="flex-1 overflow-hidden flex flex-col">
            {/* 12-card device grid driven by the static registry. */}
            <div className="flex-1 min-h-0 overflow-auto p-2">
              <div className="grid gap-1.5 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {DEVICE_REGISTRY.map((entry) => (
                  <DeviceCard
                    key={entry.slot}
                    entry={entry}
                    dispatchCommand={dispatchCommand}
                    onCheckImpedance={handleCheckImpedance}
                    onCalibrate={handleCalibrate}
                    compact
                  />
                ))}
              </div>
            </div>
            <BottomCommandBar dispatchCommand={dispatchCommand} connected={connected} />
          </main>

          <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
            <SheetContent side="left" className="w-[320px] p-0 bg-slate-50">
              <Sidebar connected={connected} />
            </SheetContent>
          </Sheet>

          {FEATURES.impedanceUI && (
            <ImpedanceModal
              device={impedanceDevice}
              open={impedanceOpen}
              onOpenChange={setImpedanceOpen}
            />
          )}
          {FEATURES.calibrationPanel && <CalibrationPanel />}
          {FEATURES.systemReboot && <SystemRebootDialog />}
          <AlertDialog open={rebootConfirmOpen} onOpenChange={setRebootConfirmOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Reboot all?</AlertDialogTitle>
                <AlertDialogDescription className="text-xs">
                  Stops DSP recording, disconnects all headsets, pulses ESP32 DTR via the bridge control
                  port, waits 5s, then runs a BLE rescan. Headsets may need a power cycle if they do
                  not advertise again.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    setRebootConfirmOpen(false);
                    runSystemRebootCommand();
                  }}
                >
                  Reboot
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Toaster position="bottom-right" richColors />
        </AppShell>
      );
    }

    return (
      <AppShell>
        <TopBar
          connected={connected}
          onOpenSidebar={() => setDrawerOpen(true)}
          onRebootRequested={() => setRebootConfirmOpen(true)}
        />
        {FEATURES.operatorNotes && (
          <div className="px-3 pt-2 flex flex-wrap gap-2 items-start">
            <StepPicker emitUiEvent={emitUiEvent} connected={connected} />
            <OperatorNotesPanel emitUiEvent={emitUiEvent} connected={connected} />
          </div>
        )}
        {FEATURES.globalControls && (
          <GlobalControlsBar dispatchCommand={dispatchCommand} connected={connected} />
        )}
        {FEATURES.sessionRecorder && (
          <div className="px-3 pt-2">
            <RecordingPanel send={send} connected={connected} />
          </div>
        )}

        <main className="p-3 space-y-3">
          {/* 12-card device grid driven by the static registry. */}
          <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {DEVICE_REGISTRY.map((entry) => (
              <DeviceCard
                key={entry.slot}
                entry={entry}
                dispatchCommand={dispatchCommand}
                onCheckImpedance={handleCheckImpedance}
                onCalibrate={handleCalibrate}
              />
            ))}
          </div>

          <div className="grid gap-2 grid-cols-1 lg:grid-cols-3">
            <div className="lg:col-span-2 min-h-[320px]">
              {FEATURES.syncGraphV3 ? (
                <Suspense
                  fallback={
                    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3 h-full flex items-center justify-center text-xs text-slate-400">
                      loading sync graph…
                    </div>
                  }
                >
                  <SyncGraph />
                </Suspense>
              ) : (
                <SyncHeatmap metric="plv" band="alpha" />
              )}
            </div>
            <div className="min-h-[260px]">
              <SystemStatusPanel
                connected={connected}
                dispatchCommand={dispatchCommand}
              />
            </div>
          </div>
        </main>

        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent side="left" className="w-[320px] p-0 bg-slate-50">
            <Sidebar connected={connected} />
          </SheetContent>
        </Sheet>

        {FEATURES.impedanceUI && (
          <ImpedanceModal
            device={impedanceDevice}
            open={impedanceOpen}
            onOpenChange={setImpedanceOpen}
          />
        )}
        {FEATURES.calibrationPanel && <CalibrationPanel />}
        {FEATURES.systemReboot && <SystemRebootDialog />}
        <AlertDialog open={rebootConfirmOpen} onOpenChange={setRebootConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reboot all?</AlertDialogTitle>
              <AlertDialogDescription className="text-xs">
                Stops DSP recording, disconnects all headsets, pulses ESP32 DTR via the bridge control
                port, waits 5s, then runs a BLE rescan. Headsets may need a power cycle if they do
                not advertise again.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setRebootConfirmOpen(false);
                  runSystemRebootCommand();
                }}
              >
                Reboot
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Toaster position="bottom-right" richColors />
      </AppShell>
    );
  }

  // ---- Legacy v2 layout (kept until FEATURES.dashboardV3 is flipped on). ----
  return (
    <AppShell>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-bold text-slate-900">Neiry Hyperscan Dashboard</h1>
          <Badge
            variant={connected ? 'default' : 'destructive'}
            className={`text-[10px] h-5 gap-1 ${connected ? 'bg-blue-600' : ''}`}
          >
            {connected ? <Bluetooth className="w-3 h-3" /> : <Activity className="w-3 h-3" />}
            {connected ? 'Gateway Online' : 'Gateway Offline'}
          </Badge>
        </div>
      </div>

      {deviceIds.length === 0 ? (
        <div className="flex items-center justify-center h-96">
          <div className="text-center">
            <Activity className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h2 className="text-lg font-medium text-slate-700">No devices detected</h2>
            <p className="text-sm text-slate-400 mt-1">
              {connected
                ? 'Start the CLI pipeline to begin streaming data.'
                : 'Connect to the gateway to receive device data.'}
            </p>
          </div>
        </div>
      ) : (
        <>
          <div
            className={`grid gap-4 mb-4 ${
              deviceIds.length === 1
                ? 'grid-cols-1'
                : deviceIds.length === 2
                  ? 'grid-cols-1 lg:grid-cols-2'
                  : deviceIds.length === 3
                    ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
                    : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'
            }`}
          >
            {deviceIds.map((id) => (
              <DevicePanel
                key={id}
                deviceId={id}
                onCheckImpedance={handleCheckImpedance}
                send={send}
              />
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SyncHeatmap metric="plv" band="alpha" />
            <BandpowerBars />
          </div>
        </>
      )}

      {FEATURES.impedanceUI && (
        <ImpedanceModal
          device={impedanceDevice}
          open={impedanceOpen}
          onOpenChange={setImpedanceOpen}
        />
      )}
      <Toaster position="bottom-right" richColors />
    </AppShell>
  );
}
