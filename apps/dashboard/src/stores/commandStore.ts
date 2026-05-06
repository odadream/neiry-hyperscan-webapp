import { create } from 'zustand';

export interface PendingCommand {
  id: string;
  scope: string;
  action: string;
  deviceId?: string;
  sentAt: number;
}

const ACK_TIMEOUT_MS = 15000;

/** Windows BLE fan-out can exceed 15s; keep slightly above Gateway CLI IPC cap. */
function ackTimeoutMs(scope: string, action: string): number {
  if (scope === 'global' && (action === 'connect_all' || action === 'disconnect_all')) {
    return 125_000;
  }
  return ACK_TIMEOUT_MS;
}

export interface CommandLifecycleHooks {
  onTimeout?: (pending: PendingCommand) => void;
}

interface CommandStoreState {
  pendingById: Record<string, PendingCommand>;
  timeouts: Record<string, ReturnType<typeof setTimeout>>;
  lastError: string | null;
  lifecycleHooks: CommandLifecycleHooks;
  setLifecycleHooks: (hooks: CommandLifecycleHooks) => void;
  markPending: (cmd: { id: string; scope: string; action: string; deviceId?: string }) => void;
  resolveAck: (ack: { id?: string; status?: string; message?: string }) => void;
  clearTransientError: () => void;
  isGlobalActionPending: (action: string) => boolean;
  isDeviceActionPending: (action: string, deviceId: string) => boolean;
  isFleetRebootPending: (moduleId: string) => boolean;
  isFleetActionPending: (action: 'fleet.start' | 'fleet.stop') => boolean;
}

export const useCommandStore = create<CommandStoreState>((set, get) => ({
  pendingById: {},
  timeouts: {},
  lastError: null,
  lifecycleHooks: {},

  setLifecycleHooks: (hooks) => {
    set({ lifecycleHooks: hooks });
  },

  markPending: ({ id, scope, action, deviceId }) => {
    const pending: PendingCommand = { id, scope, action, deviceId, sentAt: Date.now() };
    const timeoutMs = ackTimeoutMs(scope, action);
    const t = setTimeout(() => {
      const cur = get();
      if (!cur.pendingById[id]) return;
      const timedOut = cur.pendingById[id];
      const { [id]: _p, ...restPending } = cur.pendingById;
      const { [id]: _t, ...restTimeouts } = cur.timeouts;
      void _p;
      void _t;
      set({
        pendingById: restPending,
        timeouts: restTimeouts,
        lastError: `Timeout (${timeoutMs / 1000}s): ${scope}.${action}`,
      });
      try {
        cur.lifecycleHooks.onTimeout?.(timedOut);
      } catch {
        /* ignore */
      }
      window.setTimeout(() => {
        get().clearTransientError();
      }, 5000);
    }, timeoutMs);
    set((s) => ({
      pendingById: { ...s.pendingById, [id]: pending },
      timeouts: { ...s.timeouts, [id]: t },
    }));
  },

  resolveAck: (ack) => {
    const id = ack.id;
    if (!id) return;
    const cur = get();
    if (!cur.pendingById[id]) return;
    const to = cur.timeouts[id];
    if (to) clearTimeout(to);
    const { [id]: _p, ...restPending } = cur.pendingById;
    const { [id]: _t, ...restTimeouts } = cur.timeouts;
    void _p;
    void _t;
    const failed = ack.status === 'error';
    set({
      pendingById: restPending,
      timeouts: restTimeouts,
      lastError: failed ? (ack.message ?? 'Command failed') : null,
    });
    if (failed) {
      window.setTimeout(() => {
        get().clearTransientError();
      }, 5000);
    }
  },

  clearTransientError: (): void => {
    set({ lastError: null });
  },

  isGlobalActionPending: (action: string): boolean => {
    for (const p of Object.values(get().pendingById)) {
      if (p.scope === 'global' && p.action === action) return true;
    }
    return false;
  },

  isDeviceActionPending: (action: string, deviceId: string): boolean => {
    for (const p of Object.values(get().pendingById)) {
      if (p.scope === 'device' && p.action === action && p.deviceId === deviceId) return true;
    }
    return false;
  },

  isFleetRebootPending: (moduleId: string): boolean => {
    for (const p of Object.values(get().pendingById)) {
      if (
        p.scope === 'fleet' &&
        p.action === 'fleet.reboot_module' &&
        p.deviceId === moduleId
      ) {
        return true;
      }
    }
    return false;
  },

  isFleetActionPending: (action): boolean => {
    for (const p of Object.values(get().pendingById)) {
      if (p.scope === 'fleet' && p.action === action) return true;
    }
    return false;
  },
}));
