import { useEffect } from 'react';
import { toast } from 'sonner';
import { useGateway } from '@/hooks/useGateway';
import { useDeviceStore } from '@/stores/deviceStore';
import { useSystemStore } from '@/stores/systemStore';
import { useHealthStore } from '@/stores/healthStore';
import { useQualityStore } from '@/stores/qualityStore';
import { useArtifactStore } from '@/stores/artifactStore';
import { useRecordingStore } from '@/stores/recordingStore';
import { useCalibrationStore } from '@/stores/calibrationStore';
import { useSyncMatrixStore } from '@/stores/syncMatrixStore';
import { useRebootStore } from '@/stores/rebootStore';
import { FEATURES } from '@/lib/features';
import { Sidebar } from './Sidebar';

interface Props {
  children: React.ReactNode;
}

export function AppShell({ children }: Props) {
  const { subscribe, connected } = useGateway();
  const handleDeviceMessage = useDeviceStore((s) => s.handleMessage);
  const handleSystemMessage = useSystemStore((s) => s.handleMessage);
  const handleHealthMessage = useHealthStore((s) => s.handleMessage);
  const handleQualityMessage = useQualityStore((s) => s.handleMessage);
  const handleArtifactMessage = useArtifactStore((s) => s.handleMessage);
  const handleRecordingMessage = useRecordingStore((s) => s.handleMessage);
  const handleCalibrationMessage = useCalibrationStore((s) => s.handleMessage);
  const handleSyncMatrixMessage = useSyncMatrixStore((s) => s.handleMessage);
  const handleRebootMessage = useRebootStore((s) => s.handleMessage);

  useEffect(() => {
    const unsub = subscribe((msg) => {
      handleDeviceMessage(msg);
      handleSystemMessage(msg);
      handleHealthMessage(msg);
      handleQualityMessage(msg);
      handleArtifactMessage(msg);
      handleRecordingMessage(msg);
      handleCalibrationMessage(msg);
      handleSyncMatrixMessage(msg);
      handleRebootMessage(msg);

      if (msg.type === 'command.ack') {
        const ack = msg as { action: string; status: string; message: string };
        if (ack.status === 'success') {
          toast.success(ack.message, { description: `Command: ${ack.action}` });
        } else {
          toast.error(ack.message, { description: `Command: ${ack.action}` });
        }
      }
    });
    return unsub;
  }, [
    subscribe,
    handleDeviceMessage,
    handleSystemMessage,
    handleHealthMessage,
    handleQualityMessage,
    handleArtifactMessage,
    handleRecordingMessage,
    handleCalibrationMessage,
    handleSyncMatrixMessage,
    handleRebootMessage,
  ]);

  // In v3 the Sidebar will be rendered as a collapsible drawer by App.tsx itself
  // (D-1). For now we keep the legacy left rail when v3 is off.
  if (FEATURES.dashboardV3) {
    return (
      <div className={`bg-slate-50 text-slate-900 ${FEATURES.compactDashboard ? 'h-screen overflow-hidden flex flex-col' : 'min-h-screen'}`}>
        {children}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <Sidebar connected={connected} />
      <main className="flex-1 min-w-0 p-4 overflow-auto">
        {children}
      </main>
    </div>
  );
}
