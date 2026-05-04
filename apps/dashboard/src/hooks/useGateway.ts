import { useEffect, useRef, useState, useCallback } from 'react';
import type { CommandScope, UIEventKind, WSMessage, WSUIEventV1 } from '@/lib/protocol';
import { useCommandStore } from '@/stores/commandStore';

export type DispatchCommandFn = (
  scope: CommandScope,
  action: string,
  opts?: { deviceId?: string; params?: Record<string, unknown> },
) => void;

/** Same hostname as the Vite page avoids Firefox/IPv6 mismatches (127.0.0.1 page vs localhost WS). */
function resolveGatewayWsUrl(): string {
  const fromEnv = import.meta.env.VITE_GATEWAY_WS_URL;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) {
    return fromEnv;
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname;
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${host}:8081`;
  }
  return 'ws://127.0.0.1:8081';
}
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;

export function useGateway() {
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastMessage, setLastMessage] = useState<WSMessage | null>(null);
  const reconnectAttempt = useRef(0);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handlersRef = useRef<Set<(msg: WSMessage) => void>>(new Set());
  const connectRef = useRef<() => void>(() => {});

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;
    if (wsRef.current?.readyState === WebSocket.CONNECTING) return;

    try {
      const wsUrl = resolveGatewayWsUrl();
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log('[Gateway] Connected');
        setConnected(true);
        reconnectAttempt.current = 0;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WSMessage;
          if (msg.type === 'command.ack') {
            useCommandStore.getState().resolveAck({
              id: msg.id,
              status: msg.status,
              message: msg.message,
            });
          }
          setLastMessage(msg);
          for (const h of handlersRef.current) {
            try {
              h(msg);
            } catch {
              /* ignore handler errors */
            }
          }
        } catch (err) {
          console.error('[Gateway] Parse error:', err);
        }
      };

      ws.onclose = () => {
        console.log('[Gateway] Disconnected');
        setConnected(false);
        wsRef.current = null;
        // Schedule reconnect
        const delay = Math.min(RECONNECT_BASE_MS * Math.pow(2, reconnectAttempt.current), RECONNECT_MAX_MS);
        reconnectAttempt.current++;
        reconnectTimer.current = setTimeout(() => connectRef.current(), delay);
      };

      ws.onerror = (err) => {
        console.error('[Gateway] WS error:', err);
      };
    } catch (err) {
      console.error('[Gateway] Connection error:', err);
    }
  }, []);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  const disconnect = useCallback(() => {
    if (reconnectTimer.current) {
      clearTimeout(reconnectTimer.current);
      reconnectTimer.current = null;
    }
    reconnectAttempt.current = Infinity; // prevent auto-reconnect
    wsRef.current?.close();
    wsRef.current = null;
    setConnected(false);
  }, []);

  const send = useCallback((msg: object) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const emitUiEvent = useCallback(
    (kind: UIEventKind, step: string | undefined, data?: Record<string, unknown>): void => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) return;
      const payload: WSUIEventV1 = {
        type: 'ui.event.v1',
        ts: Date.now(),
        kind,
        ...(step !== undefined && step.length > 0 ? { step } : {}),
        ...(data !== undefined ? { data } : {}),
      };
      wsRef.current.send(JSON.stringify(payload));
    },
    [],
  );

  useEffect(() => {
    useCommandStore.getState().setLifecycleHooks({
      onTimeout: (pending) => {
        emitUiEvent('command.timeout', undefined, {
          id: pending.id,
          scope: pending.scope,
          action: pending.action,
          deviceId: pending.deviceId,
          sentAt: pending.sentAt,
          waitedMs: Date.now() - pending.sentAt,
        });
      },
    });
    return () => {
      useCommandStore.getState().setLifecycleHooks({});
    };
  }, [emitUiEvent]);

  const dispatchCommand = useCallback<DispatchCommandFn>((scope, action, opts) => {
    const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const fleetModuleId =
      scope === 'fleet' &&
      action === 'fleet.reboot_module' &&
      opts?.params &&
      typeof opts.params.moduleId === 'string'
        ? opts.params.moduleId
        : undefined;
    useCommandStore.getState().markPending({
      id,
      scope,
      action,
      deviceId: opts?.deviceId ?? fleetModuleId,
    });
    const sentAt = useCommandStore.getState().pendingById[id]?.sentAt ?? Date.now();
    emitUiEvent('command.dispatched', undefined, {
      id,
      scope,
      action,
      deviceId: opts?.deviceId ?? fleetModuleId,
      sentAt,
    });
    const payload: Record<string, unknown> = {
      type: 'command',
      scope,
      action,
      id,
    };
    if (opts?.deviceId !== undefined) {
      payload.deviceId = opts.deviceId;
    }
    if (opts?.params !== undefined) {
      payload.params = opts.params;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, [emitUiEvent]);

  const subscribe = useCallback((handler: (msg: WSMessage) => void) => {
    handlersRef.current.add(handler);
    return () => { handlersRef.current.delete(handler); };
  }, []);

  useEffect(() => {
    connect();
    return () => {
      disconnect();
    };
  }, [connect, disconnect]);

  return { connected, lastMessage, send, emitUiEvent, dispatchCommand, subscribe, connect, disconnect };
}
