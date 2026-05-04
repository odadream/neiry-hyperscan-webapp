import { useEffect, useRef, useState, useCallback } from 'react';
import type { WSMessage } from '@/lib/protocol';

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
      const ws = new WebSocket(resolveGatewayWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        console.log('[Gateway] Connected');
        setConnected(true);
        reconnectAttempt.current = 0;
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as WSMessage;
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

  return { connected, lastMessage, send, subscribe, connect, disconnect };
}
