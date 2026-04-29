import { useEffect } from 'react';
import { toast } from 'sonner';
import { useGateway } from '@/hooks/useGateway';
import { useDeviceStore } from '@/stores/deviceStore';
import { useSystemStore } from '@/stores/systemStore';
import { Sidebar } from './Sidebar';

interface Props {
  children: React.ReactNode;
}

export function AppShell({ children }: Props) {
  const { subscribe, connected } = useGateway();
  const handleDeviceMessage = useDeviceStore((s) => s.handleMessage);
  const handleSystemMessage = useSystemStore((s) => s.handleMessage);

  useEffect(() => {
    const unsub = subscribe((msg) => {
      handleDeviceMessage(msg);
      handleSystemMessage(msg);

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
  }, [subscribe, handleDeviceMessage, handleSystemMessage]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      <Sidebar connected={connected} />
      <main className="flex-1 min-w-0 p-4 overflow-auto">
        {children}
      </main>
    </div>
  );
}
