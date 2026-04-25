import { useState, useCallback } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import DevicePanel from '@/components/device/DevicePanel';
import { SyncHeatmap } from '@/components/charts/SyncHeatmap';
import { BandpowerBars } from '@/components/charts/BandpowerBars';
import { ImpedanceModal } from '@/components/impedance/ImpedanceModal';
import { useDeviceStore } from '@/stores/deviceStore';
import { useGateway } from '@/hooks/useGateway';
import type { DeviceUIState } from '@/lib/protocol';
import { Badge } from '@/components/ui/badge';
import { Activity, Bluetooth } from 'lucide-react';

export default function App() {
  const deviceIds = useDeviceStore((s) => s.getDeviceIds());
  const devices = useDeviceStore((s) => s.devices);
  const { connected } = useGateway();

  const [impedanceDevice, setImpedanceDevice] = useState<DeviceUIState | null>(null);
  const [impedanceOpen, setImpedanceOpen] = useState(false);

  const handleCheckImpedance = useCallback((deviceId: string) => {
    const dev = devices.get(deviceId);
    if (!dev) return;
    setImpedanceDevice(dev);
    setImpedanceOpen(true);
  }, [devices]);

  const streamingCount = Array.from(devices.values()).filter((d) => d.connectionState === 'streaming').length;

  return (
    <AppShell>
      {/* Top Bar */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-bold text-slate-900">Neiry Hyperscan Dashboard</h1>
          <Badge variant={connected ? 'default' : 'destructive'} className={`text-[10px] h-5 gap-1 ${connected ? 'bg-blue-600' : ''}`}>
            {connected ? <Bluetooth className="w-3 h-3" /> : <Activity className="w-3 h-3" />}
            {connected ? 'Gateway Online' : 'Gateway Offline'}
          </Badge>
        </div>
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <span>{deviceIds.length} devices</span>
          <span className="text-slate-300">|</span>
          <span>{streamingCount} streaming</span>
        </div>
      </div>

      {/* Device Grid */}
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
          <div className={`grid gap-4 mb-4 ${
            deviceIds.length === 1 ? 'grid-cols-1' :
            deviceIds.length === 2 ? 'grid-cols-1 lg:grid-cols-2' :
            deviceIds.length === 3 ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3' :
            'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4'
          }`}>
            {deviceIds.map((id) => (
              <DevicePanel
                key={id}
                device={devices.get(id)!}
                onCheckImpedance={handleCheckImpedance}
              />
            ))}
          </div>

          {/* Bottom Row: Sync + Bandpower */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SyncHeatmap metric="plv" band="alpha" />
            <BandpowerBars />
          </div>
        </>
      )}

      <ImpedanceModal
        device={impedanceDevice}
        open={impedanceOpen}
        onOpenChange={setImpedanceOpen}
      />
    </AppShell>
  );
}
