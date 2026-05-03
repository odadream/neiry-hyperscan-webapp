import { useState, useCallback, Suspense, lazy } from 'react';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/layout/AppShell';
import { TopBar } from '@/components/layout/TopBar';
import { Sidebar } from '@/components/layout/Sidebar';
import { GlobalControlsBar } from '@/components/controls/GlobalControlsBar';
import DeviceCard from '@/components/device/DeviceCard';
import DevicePanel from '@/components/device/DevicePanel';
import { SystemStatusPanel } from '@/components/system/SystemStatusPanel';
import { SyncHeatmap } from '@/components/charts/SyncHeatmap';

// Lazy-loaded so the ~570 KB Cytoscape bundle only ships when the flag is on.
const SyncGraph = lazy(() =>
  import('@/components/charts/SyncGraph').then((m) => ({ default: m.SyncGraph })),
);
import { BandpowerBars } from '@/components/charts/BandpowerBars';
import { ImpedanceModal } from '@/components/impedance/ImpedanceModal';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Activity, Bluetooth } from 'lucide-react';
import { useDeviceStore } from '@/stores/deviceStore';
import { useGateway } from '@/hooks/useGateway';
import { FEATURES } from '@/lib/features';
import { DEVICE_REGISTRY } from '@/lib/deviceRegistry';
import type { DeviceUIState } from '@/lib/protocol';

export default function App() {
  const { connected, send } = useGateway();
  const deviceIds = useDeviceStore((s) => s.deviceIds);

  const [impedanceDevice, setImpedanceDevice] = useState<DeviceUIState | null>(null);
  const [impedanceOpen, setImpedanceOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleCheckImpedance = useCallback((deviceId: string) => {
    const dev = useDeviceStore.getState().getDevice(deviceId);
    if (!dev) return;
    setImpedanceDevice(dev);
    setImpedanceOpen(true);
  }, []);

  const handleCalibrate = useCallback(
    (deviceId: string) => {
      send({
        type: 'command',
        scope: 'calibration',
        action: 'start',
        deviceId,
        id: `cal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
    },
    [send],
  );

  const handleRebootRequested = useCallback(() => {
    if (!FEATURES.systemReboot) return;
    send({
      type: 'command',
      scope: 'system',
      action: 'reboot',
      id: `reboot-${Date.now()}`,
    });
  }, [send]);

  if (FEATURES.dashboardV3) {
    return (
      <AppShell>
        <TopBar
          connected={connected}
          onOpenSidebar={() => setDrawerOpen(true)}
          onRebootRequested={handleRebootRequested}
        />
        {FEATURES.globalControls && <GlobalControlsBar send={send} connected={connected} />}

        <main className="p-3 space-y-3">
          {/* 12-card device grid driven by the static registry. */}
          <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {DEVICE_REGISTRY.map((entry) => (
              <DeviceCard
                key={entry.slot}
                entry={entry}
                send={send}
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
              <SystemStatusPanel connected={connected} />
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
