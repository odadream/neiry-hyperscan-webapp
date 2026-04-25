import { memo } from 'react';
import { useSystemStore } from '@/stores/systemStore';
import { Badge } from '@/components/ui/badge';
import { Server, Globe, Usb } from 'lucide-react';

export const SystemStatusCard = memo(function SystemStatusCard() {
  const system = useSystemStore();

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3">
      <h3 className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1">
        <Server className="w-3.5 h-3.5" /> System Status
      </h3>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          {Object.entries(system.modules).map(([name, active]) => (
            <div key={name} className="flex items-center justify-between bg-slate-50 rounded p-1.5 border border-slate-100">
              <span className="text-[10px] text-slate-600 capitalize">{name.replace(/_/g, ' ')}</span>
              <div className={`w-2 h-2 rounded-full ${active ? 'bg-green-500' : 'bg-gray-300'}`} />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-3 text-[10px] text-slate-500">
          <div className="flex items-center gap-1">
            <Globe className="w-3 h-3" />
            <span>OCS: {system.ports.osc}</span>
          </div>
          <div className="flex items-center gap-1">
            <Globe className="w-3 h-3" />
            <span>WS: {system.ports.websocket}</span>
          </div>
        </div>
        {system.adapters.length > 0 && (
          <div className="space-y-1">
            {system.adapters.map((a) => (
              <div key={a.name} className="flex items-center gap-1.5 text-[10px]">
                <Usb className="w-3 h-3 text-slate-400" />
                <span className="text-slate-600">{a.name}</span>
                <Badge variant="outline" className={`text-[9px] h-4 ${a.status === 'ok' ? 'text-green-600 border-green-300' : a.status === 'busy' ? 'text-amber-600 border-amber-300' : 'text-red-600 border-red-300'}`}>
                  {a.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
});
