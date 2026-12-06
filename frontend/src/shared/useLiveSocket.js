import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './AuthContext';

export function useLiveSocket() {
  const { token } = useAuth();
  const [isConnected, setIsConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState(null);

  const socketRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const pingIntervalRef = useRef(null);
  const backoffRef = useRef(1000); // 1s initial backoff
  const listenersRef = useRef(new Map());

  // Subscribe to specific event type ('WEATHER_PREDICTION_UPDATED' | 'ZONE_ALERT_DISPATCHED')
  const subscribe = useCallback((eventType, callback) => {
    if (!listenersRef.current.has(eventType)) {
      listenersRef.current.set(eventType, new Set());
    }
    listenersRef.current.get(eventType).add(callback);

    return () => {
      const set = listenersRef.current.get(eventType);
      if (set) {
        set.delete(callback);
      }
    };
  }, []);

  const connect = useCallback(() => {
    const envWs = import.meta.env.VITE_WS_URL;
    let wsUrl = envWs;
    if (!wsUrl || wsUrl.startsWith('/')) {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrl = `${protocol}//${window.location.host}/ws/live`;
    }

    if (token) {
      wsUrl += `?token=${encodeURIComponent(token)}`;
    }

    try {
      const ws = new WebSocket(wsUrl);
      socketRef.current = ws;

      ws.onopen = () => {
        setIsConnected(true);
        backoffRef.current = 1000;

        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        if (event.data === 'pong') return;
        try {
          const payload = JSON.parse(event.data);
          if (payload.type === 'pong') return;

          setLastEvent(payload);

          if (payload.event && listenersRef.current.has(payload.event)) {
            listenersRef.current.get(payload.event).forEach((cb) => {
              try {
                cb(payload.data || payload);
              } catch (err) {
                console.error('Error in socket listener:', err);
              }
            });
          }
        } catch {
          // Ignore non-JSON payloads
        }
      };

      ws.onclose = () => {
        setIsConnected(false);
        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);

        const delay = backoffRef.current;
        backoffRef.current = Math.min(delay * 1.5, 15000);
        reconnectTimeoutRef.current = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    } catch (err) {
      console.warn('WebSocket connection error, retrying:', err);
      reconnectTimeoutRef.current = setTimeout(connect, 3000);
    }
  }, [token]);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
      if (socketRef.current) {
        socketRef.current.close();
      }
    };
  }, [connect]);

  return {
    isConnected,
    lastEvent,
    subscribe,
  };
}
