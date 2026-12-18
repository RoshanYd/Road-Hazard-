'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuthStore } from '../store/authStore';
import { getClientAccessToken } from './api';

export type WSEventType = 'STATUS_UPDATE' | 'ADMIN_RESPONSE' | 'NOTE_ADDED' | 'SENSOR_ALERT' | 'PROXIMITY_ALERT';
type WSControlEventType = 'AUTH_SUCCESS' | 'AUTH_ERROR' | 'CONNECTED' | 'PONG';

export interface WSEvent {
    type: WSEventType | WSControlEventType;
    reportId?: string;
    message?: string;
    timestamp?: string;
    [key: string]: any;
}

type EventHandler = (event: WSEvent) => void;

interface UseWebSocketReturn {
    isConnected: boolean;
    isAuthenticated: boolean;
    on: (type: WSEventType, handler: EventHandler) => () => void;
    connectionState: 'connecting' | 'connected' | 'disconnected' | 'reconnecting';
}

function getWebSocketUrl(): string {
    if (typeof window === 'undefined') return '';
    if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL;
    if (process.env.NEXT_PUBLIC_API_URL) {
        try {
            const url = new URL(process.env.NEXT_PUBLIC_API_URL);
            const wsProtocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
            return `${wsProtocol}//${url.host}/ws`;
        } catch {
            // fallback below
        }
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.hostname}:5000/ws`;
}

const WS_URL = getWebSocketUrl();

export function useWebSocket(): UseWebSocketReturn {
    const { user, accessToken } = useAuthStore();
    const wsRef = useRef<WebSocket | null>(null);
    const handlersRef = useRef<Map<WSEventType, Set<EventHandler>>>(new Map());
    const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const reconnectAttemptRef = useRef(0);
    const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'disconnected' | 'reconnecting'>('disconnected');
    const [isAuthenticated, setIsAuthenticated] = useState(false);

    const connect = useCallback(() => {
        if (!user || typeof window === 'undefined' || !WS_URL) return;

        const token = accessToken || getClientAccessToken();

        try {
            const ws = new WebSocket(WS_URL);
            wsRef.current = ws;
            setConnectionState('connecting');

            ws.onopen = () => {
                setConnectionState('connected');
                reconnectAttemptRef.current = 0;
                // Authenticate explicitly via token message (handshake HttpOnly cookie also auto-authenticates when permitted)
                if (token) {
                    ws.send(JSON.stringify({ type: 'AUTH', token }));
                }
            };

            ws.onmessage = (event) => {
                try {
                    const data: WSEvent = JSON.parse(event.data);

                    if (data.type === 'AUTH_SUCCESS') {
                        setIsAuthenticated(true);
                        return;
                    }

                    if (data.type === 'AUTH_ERROR') {
                        console.warn('WebSocket auth failed:', data.message);
                        setIsAuthenticated(false);
                        return;
                    }

                    if (data.type === 'CONNECTED' || data.type === 'PONG') return;

                    const handlers = handlersRef.current.get(data.type as WSEventType);
                    if (handlers) {
                        handlers.forEach(handler => handler(data));
                    }
                } catch {
                    // Ignore parse errors
                }
            };

            ws.onclose = () => {
                setConnectionState('disconnected');
                setIsAuthenticated(false);
                wsRef.current = null;

                const attempt = reconnectAttemptRef.current;
                if (attempt < 10) {
                    const delay = Math.min(1000 * Math.pow(2, attempt), 30000);
                    reconnectAttemptRef.current++;
                    setConnectionState('reconnecting');
                    reconnectTimeoutRef.current = setTimeout(connect, delay);
                }
            };

            ws.onerror = () => {
                // onclose handles reconnect cleanly
            };
        } catch {
            setConnectionState('disconnected');
        }
    }, [user, accessToken]);

    useEffect(() => {
        connect();

        return () => {
            if (reconnectTimeoutRef.current) {
                clearTimeout(reconnectTimeoutRef.current);
            }
            if (wsRef.current) {
                wsRef.current.close();
                wsRef.current = null;
            }
        };
    }, [connect]);

    const on = useCallback((type: WSEventType, handler: EventHandler) => {
        if (!handlersRef.current.has(type)) {
            handlersRef.current.set(type, new Set());
        }
        handlersRef.current.get(type)!.add(handler);

        return () => {
            handlersRef.current.get(type)?.delete(handler);
        };
    }, []);

    return {
        isConnected: connectionState === 'connected',
        isAuthenticated,
        on,
        connectionState,
    };
}
